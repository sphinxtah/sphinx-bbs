/* jslint node: true */
'use strict';

//
//  The Sphinx BBS: member administration, without any screens.
//
//  Used by the SysOp's member screens (sphinx_members.js) and the login screen
//  (sphinx_login.js). ENiGMA has the account states but no timed suspension,
//  and its account commands exist only in oputil, on the server.
//
//  Suspension: the account is "disabled" (ENiGMA then refuses the login, on
//  every login path) and SUSPENDED_UNTIL holds the end. The first login try
//  after that lifts it. Lock and disable without an end stay until the SysOp
//  lifts them.
//
//  Members who are online are changed through their session's own User object,
//  so what the session holds in memory stays in step with the database.
//

const crypto = require('crypto');
const moment = require('moment');

//  core modules are required on use: ENiGMA requires every mod at startup,
//  before its configuration is loaded
const core = name => require(`../../core/${name}`);
const props = () => core('user_property.js');

const SUSPENDED_UNTIL = 'sphinx_suspended_until';
const MAX_SUSPEND_DAYS = 60;

exports.SUSPENDED_UNTIL = SUSPENDED_UNTIL;
exports.MAX_SUSPEND_DAYS = MAX_SUSPEND_DAYS;

const promisify = fn =>
    new Promise((resolve, reject) =>
        fn((err, ...values) =>
            err ? reject(err) : resolve(values.length > 1 ? values : values[0])
        )
    );

class MemberError extends Error {}
exports.MemberError = MemberError;

//  ---- Reading ------------------------------------------------------------

function suspendedUntil(properties) {
    const { AccountStatus } = core('user.js');
    if (parseInt(properties[props().AccountStatus], 10) !== AccountStatus.disabled) {
        return null; //  whatever is stored is left over
    }
    const until = moment(properties[SUSPENDED_UNTIL] || NaN);
    return until.isValid() ? until : null;
}

//
//  -> { key, text, until }: active, suspended, locked, autolocked, disabled or
//  inactive. A suspension or automatic lock that has run out counts as active,
//  because the next login clears it.
//
function accountState(properties, now = moment()) {
    const User = core('user.js');
    const until = suspendedUntil(properties);
    if (until) {
        return until.isAfter(now)
            ? { key: 'suspended', until, text: 'Suspended' }
            : { key: 'active', text: 'Active' };
    }

    switch (User.getEffectiveAccountStatus(properties)) {
        case User.AccountStatus.active:
            return { key: 'active', text: 'Active' };
        case User.AccountStatus.inactive:
            return { key: 'inactive', text: 'Not activated' };
        case User.AccountStatus.locked:
            return properties[props().AccountLockedTs]
                ? { key: 'autolocked', text: 'Locked (auto)' }
                : { key: 'locked', text: 'Locked' };
        default:
            return { key: 'disabled', text: 'Disabled' };
    }
}

//  The session a member is logged in on, if any
function findClient(userId) {
    const { getActiveConnections, AllConnections } = core('client_connections.js');
    return getActiveConnections(AllConnections).find(
        c => c.user && c.user.userId === userId && c.user.isAuthenticated()
    );
}

function toMember(userId, userName, properties, now) {
    const client = findClient(userId);
    return {
        userId,
        userName,
        properties,
        state: accountState(properties, now),
        node: client ? client.node : null,
        activity: client ? describeActivity(client) : '',
    };
}

function describeActivity(client) {
    try {
        return client.currentMenuModule.menuConfig.desc || '';
    } catch (e) {
        return ''; //  between menus
    }
}

async function listMembers() {
    const { dbs } = core('database.js');
    const users = dbs.user.prepare('SELECT id, user_name FROM user ORDER BY id;').all();
    const byId = new Map(users.map(u => [u.id, {}]));
    for (const row of dbs.user
        .prepare('SELECT user_id, prop_name, prop_value FROM user_property;')
        .iterate()) {
        if (byId.has(row.user_id)) {
            byId.get(row.user_id)[row.prop_name] = row.prop_value;
        }
    }
    const now = moment();
    return users.map(u => toMember(u.id, u.user_name, byId.get(u.id), now));
}

async function getMember(userId) {
    const { dbs } = core('database.js');
    const row = dbs.user.prepare('SELECT user_name FROM user WHERE id = ?;').get(userId);
    if (!row) {
        return null;
    }
    const properties = await promisify(cb => core('user.js').loadProperties(userId, cb));
    return toMember(userId, row.user_name, properties, moment());
}

//  ---- Changing -----------------------------------------------------------

//  The User object to change: the live one of a member who is online
async function userFor(userId) {
    const client = findClient(userId);
    if (client) {
        return client.user;
    }
    const User = core('user.js');
    if (!(await getMember(userId))) {
        throw new MemberError('That member no longer exists.');
    }
    return promisify(cb => User.getUser(userId, cb));
}

//  The board's owner, and whoever is asking, cannot be shut out from here
function refuseSelf(userId, byUserId, what) {
    const User = core('user.js');
    if (User.isRootUserId(userId)) {
        throw new MemberError(`The SysOp account can't be ${what}.`);
    }
    if (userId === byUserId) {
        throw new MemberError(`You can't have your own account ${what}.`);
    }
}

async function setStatus(user, status) {
    await promisify(cb => user.setAccountStatusBySysop(status, cb));
    await promisify(cb => user.removeProperty(SUSPENDED_UNTIL, cb));
    if (status !== core('user.js').AccountStatus.active) {
        await promisify(cb => core('rest/auth.js').revokeAllForUser(user.userId, cb));
    }
}

//
//  Show |lines| on the member's screen and hang up. Resolves to whether they
//  were online, once the session is gone.
//
function disconnect(userId, lines) {
    const client = findClient(userId);
    if (!client) {
        return Promise.resolve(false);
    }
    try {
        client.term.write(
            `${core('ansi_term.js').resetScreen()}\r\n${lines.map(l => `  ${l}`).join('\r\n')}\r\n`
        );
    } catch (e) {
        /* the caller is already going */
    }
    return new Promise(resolve =>
        setTimeout(() => {
            core('client_connections.js').removeClient(client);
            resolve(true);
        }, 750)
    );
}

async function kick(userId, byUserId) {
    refuseSelf(userId, byUserId, 'disconnected');
    return disconnect(userId, ['The SysOp has ended your call.']);
}

const formatUntil = until => until.format('ddd MMM D, YYYY h:mm a');
exports.formatUntil = formatUntil;

async function suspend(userId, days, byUserId) {
    refuseSelf(userId, byUserId, 'suspended');
    if (!Number.isInteger(days) || days < 1 || days > MAX_SUSPEND_DAYS) {
        throw new MemberError(`A suspension is 1 to ${MAX_SUSPEND_DAYS} days.`);
    }
    const until = moment().add(days, 'days');
    const user = await userFor(userId);
    await setStatus(user, core('user.js').AccountStatus.disabled);
    await promisify(cb => user.persistProperty(SUSPENDED_UNTIL, until.format(), cb));
    const wasOnline = await disconnect(userId, [
        'Your account has been suspended by the SysOp.',
        `You can call again after ${formatUntil(until)}.`,
    ]);
    return { until, wasOnline };
}

async function lock(userId, byUserId) {
    refuseSelf(userId, byUserId, 'locked');
    const user = await userFor(userId);
    await setStatus(user, core('user.js').AccountStatus.locked);
    const wasOnline = await disconnect(userId, [
        'Your account has been locked by the SysOp.',
    ]);
    return { wasOnline };
}

//  Ends a suspension, a lock of either kind, "disabled" and "not activated"
async function activate(userId) {
    await setStatus(await userFor(userId), core('user.js').AccountStatus.active);
}

const clean = text =>
    String(text || '')
        .replace(/[\x00-\x1f\x7f-\x9f]/g, '')
        .trim();

const sameText = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

async function rename(userId, newName) {
    const User = core('user.js');
    if (User.isRootUserId(userId)) {
        throw new MemberError("The SysOp's handle is changed on the server, not here.");
    }
    const user = await userFor(userId);
    newName = clean(newName);
    if (newName === user.username) {
        return;
    }
    if (!sameText(newName, user.username)) {
        await validateHandle(newName);
    }
    core('database.js')
        .dbs.user.prepare('UPDATE user SET user_name = ? WHERE id = ?;')
        .run(newName, userId);
    user.username = newName;
}

async function validateHandle(name) {
    const { usernameMin, usernameMax } = core('config.js').get().users;
    const { ErrorReasons } = core('enig_error.js');
    try {
        await promisify(cb => core('system_view_validate.js').validateUserNameAvail(name, cb));
    } catch (err) {
        const why = {
            [ErrorReasons.ValueTooShort]: `A handle is ${usernameMin} to ${usernameMax} characters.`,
            [ErrorReasons.ValueTooLong]: `A handle is ${usernameMin} to ${usernameMax} characters.`,
            [ErrorReasons.NotAvailable]: 'That handle is taken.',
            [ErrorReasons.NotAllowed]: 'That handle is reserved.',
        }[err.reasonCode];
        throw new MemberError(why || "That handle can't be used (letters, digits, spaces).");
    }
}

//
//  The profile fields that can be edited, in the order they are shown.
//  check() returns what to store, or throws a MemberError.
//
const FIELDS = {
    realName: {
        prop: 'RealName',
        max: 32,
        //  LORD and others key a player on it: two members with one real name
        //  would be the same player
        check: async (value, member) => {
            if (!value) {
                throw new MemberError("The real name can't be empty.");
            }
            const taken = (await listMembers()).find(
                m =>
                    m.userId !== member.userId &&
                    (sameText(m.userName, value) ||
                        sameText(m.properties[props().RealName], value))
            );
            if (taken) {
                throw new MemberError(`${taken.userName} already goes by that name.`);
            }
            return value;
        },
    },
    location: { prop: 'Location', max: 32 },
    affiliation: { prop: 'Affiliations', max: 32 },
    email: {
        prop: 'EmailAddress',
        max: 255,
        check: async (value, member) => {
            if (!value) {
                return value;
            }
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
                throw new MemberError("That doesn't look like an email address.");
            }
            const taken = (await listMembers()).find(
                m =>
                    m.userId !== member.userId &&
                    sameText(m.properties[props().EmailAddress], value)
            );
            if (taken) {
                throw new MemberError(`${taken.userName} already uses that address.`);
            }
            return value;
        },
    },
    web: { prop: 'WebAddress', max: 255 },
    birthdate: {
        prop: 'Birthdate',
        max: 10,
        check: async value => {
            const date = moment(value, ['YYYY/M/D', 'YYYY-M-D'], true);
            if (!date.isValid() || date.isAfter(moment()) || date.year() < 1900) {
                throw new MemberError('Use YYYY/MM/DD, for example 1990/03/27.');
            }
            return date.format('YYYY-MM-DD');
        },
    },
    sex: { prop: 'Sex', max: 1, check: async value => value.toUpperCase() },
    //  minutes; empty = the board's own limit (none), 0 = no limit
    dailyTime: {
        prop: 'TimeMinutesPerDay',
        max: 4,
        removeEmpty: true,
        check: async value => {
            if (value && (!/^\d+$/.test(value) || parseInt(value, 10) > 1440)) {
                throw new MemberError('Minutes a day, 0 to 1440.');
            }
            return value && String(parseInt(value, 10));
        },
    },
};
exports.FIELDS = FIELDS;

async function setField(userId, name, text) {
    const field = FIELDS[name];
    const member = await getMember(userId);
    if (!member) {
        throw new MemberError('That member no longer exists.');
    }
    let value = clean(text).slice(0, field.max);
    if (field.check) {
        value = await field.check(value, member);
    }
    const user = await userFor(userId);
    const prop = props()[field.prop];
    if (!value && field.removeEmpty) {
        return promisify(cb => user.removeProperty(prop, cb));
    }
    return promisify(cb => user.persistProperty(prop, value, cb));
}

function passwordMin() {
    return core('config.js').get().users.passwordMin;
}

//  Easy to read out over the phone: no 0/O or 1/l/i
function makePassword() {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    const group = () =>
        Array.from({ length: 4 }, () => chars[crypto.randomInt(chars.length)]).join('');
    return `${group()}-${group()}-${group()}`;
}

function checkPassword(password) {
    const { passwordMin: min, passwordMax: max } = core('config.js').get().users;
    if (password.length < min || password.length > max) {
        throw new MemberError(`A password is ${min} to ${max} characters.`);
    }
}

//  An empty |password| makes one up. Resolves to the password set.
async function setPassword(userId, password) {
    password = password || makePassword();
    checkPassword(password);
    const user = await userFor(userId);
    await promisify(cb => user.setNewAuthCredentials(password, cb));
    //  whoever needs a new password has often just used up their tries
    if (accountState(user.properties).key === 'autolocked') {
        await activate(userId);
    }
    return password;
}

async function validateNewMember({ userName, realName }) {
    await validateHandle(clean(userName));
    if (realName !== undefined) {
        await FIELDS.realName.check(clean(realName), { userId: 0 });
    }
}

//  As the sign-up form does it (core/nua.js). Resolves to { userId, password }.
async function createMember({ userName, realName, password }, sessionId) {
    const User = core('user.js');
    const P = props();
    const { getISOTimestampString } = core('database.js');
    const messageArea = core('message_area.js');

    password = password || makePassword();
    checkPassword(password);
    await validateNewMember({ userName, realName });

    const confTag = messageArea.getDefaultMessageConferenceTag(null, true) || '';
    const areaTag = messageArea.getDefaultMessageAreaTagByConfTag(null, confTag, true) || '';
    const theme = core('config.js').get().theme.default;

    const user = new User();
    user.username = clean(userName);
    user.properties = {
        [P.RealName]: clean(realName),
        [P.Birthdate]: getISOTimestampString(),
        [P.Sex]: '',
        [P.Location]: '',
        [P.Affiliations]: '',
        [P.EmailAddress]: '',
        [P.WebAddress]: '',
        [P.AccountCreated]: getISOTimestampString(),
        [P.NewScanMinTimestamp]: getISOTimestampString(),
        [P.MessageConfTag]: confTag,
        [P.MessageAreaTag]: areaTag,
        [P.TermHeight]: 25,
        [P.TermWidth]: 80,
        [P.ThemeId]: theme === '*' ? 'luciano_blocktronics' : theme,
    };
    await promisify(cb => user.create({ password, sessionId }, cb));
    if (accountState(user.properties).key !== 'active') {
        await activate(user.userId); //  the SysOp made it: nothing to approve
    }
    return { userId: user.userId, password };
}

//
//  Permanent. What "oputil user rm" removes, plus the links from remaining
//  messages to the account: SQLite hands the ID of the newest account, once
//  deleted, to the next one, and a new member would otherwise be taken for
//  the author and addressee of the old one's messages.
//
//  Mail to the member goes; what they wrote stays, under their handle. Their
//  characters in the doors are the doors' own data and are not touched.
//
async function deleteMember(userId, byUserId) {
    refuseSelf(userId, byUserId, 'deleted');
    const user = await userFor(userId);

    //  no way back in between hanging up and the end
    await setStatus(user, core('user.js').AccountStatus.disabled);
    const wasOnline = await disconnect(userId, ['Your account has been closed.']);

    const { dbs } = core('database.js');
    const { WellKnownAreaTags } = core('message_const.js');
    const id = String(userId);

    dbs.message.transaction(() => {
        dbs.message
            .prepare(
                `DELETE FROM message WHERE area_tag = ? AND message_id IN (
                    SELECT message_id FROM message_meta
                    WHERE meta_category = 'System' AND meta_name = 'local_to_user_id'
                        AND meta_value = ?);`
            )
            .run(WellKnownAreaTags.Private, id);
        dbs.message
            .prepare(
                `DELETE FROM message_meta
                WHERE meta_category = 'System'
                    AND meta_name IN ('local_to_user_id', 'local_from_user_id')
                    AND meta_value = ?;`
            )
            .run(id);
        dbs.message
            .prepare('DELETE FROM user_message_area_last_read WHERE user_id = ?;')
            .run(userId);
    })();

    dbs.system.prepare('DELETE FROM user_event_log WHERE user_id = ?;').run(userId);
    dbs.file.prepare('DELETE FROM file_user_rating WHERE user_id = ?;').run(userId);

    //  properties, API keys and the rest go with the user row (cascade)
    dbs.user.transaction(() => {
        dbs.user.prepare('DELETE FROM user_group_member WHERE user_id = ?;').run(userId);
        dbs.user.prepare('DELETE FROM user WHERE id = ?;').run(userId);
    })();

    return { wasOnline };
}

//  ---- Login --------------------------------------------------------------

async function propertiesByName(userName) {
    const User = core('user.js');
    let userId;
    try {
        [userId] = await promisify(cb => User.getUserIdAndName(userName, cb));
    } catch (e) {
        return null; //  no such member: the login says so itself
    }
    const properties = await promisify(cb =>
        User.loadProperties(
            userId,
            { names: [props().AccountStatus, SUSPENDED_UNTIL] },
            cb
        )
    );
    return { userId, properties };
}

//
//  Before a login: lift a suspension that has run out. Resolves to the end of
//  one that has not, else null.
//
async function checkSuspension(userName) {
    const found = await propertiesByName(userName);
    if (!found || !found.properties[SUSPENDED_UNTIL]) {
        return null;
    }
    const { userId, properties } = found;
    const until = suspendedUntil(properties);
    if (until && until.isAfter(moment())) {
        return until;
    }
    if (until) {
        await activate(userId);
        core('logger.js').log.info({ userId, userName }, 'Suspension over; account active');
    } else {
        //  the status was changed some other way (oputil): the date is stale
        const user = await userFor(userId);
        await promisify(cb => user.removeProperty(SUSPENDED_UNTIL, cb));
    }
    return null;
}

Object.assign(exports, {
    accountState,
    refuseSelf,
    listMembers,
    getMember,
    kick,
    suspend,
    lock,
    activate,
    rename,
    setField,
    passwordMin,
    setPassword,
    validateNewMember,
    createMember,
    deleteMember,
    checkSuspension,
});
