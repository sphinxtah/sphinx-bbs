/* jslint node: true */
'use strict';

//
//  The Sphinx BBS: the SysOp's member screens ([U] on the SysOp menu).
//
//    member list    every account, with status and last call; find, sort, add
//    member editor  one account: profile fields, password, suspend, lock,
//                   disconnect, delete
//
//  Drawn by this module itself, not from art and views: nearly everything on
//  these screens is data, and prompts come and go on the bottom lines. What
//  the actions do is in member_admin.js.
//
//  Used in config/menus/sphinx-main.hjson as
//  module: @userModule:sphinx/sphinx_members, with an acs that only lets the
//  SysOp in. Mounted read-only at /enigma-bbs/mods/sphinx.
//

const iconv = require('iconv-lite');
const moment = require('moment');

//  core modules are required on use: ENiGMA requires every mod at startup,
//  before its configuration is loaded
const core = name => require(`../../core/${name}`);
const admin = require('./member_admin.js');

exports.moduleInfo = {
    name: 'Sphinx Members',
    desc: 'Member list and user management for the SysOp',
    author: 'The Sphinx BBS',
    packageName: 'co.thesphinx.members',
};

const WIDTH = 80;
const LIST_TOP = 5;
const LIST_ROWS = 13;
const INFO_ROW = 22; //  and the one after it
const PROMPT_ROW = 24;
const REFRESH_MS = 5000;

//  The board's colours (tools/art/make_art.py)
const SGR = {
    text: '0;37',
    dim: '0;1;30',
    bright: '0;1;37',
    key: '0;1;33',
    bracket: '0;1;34',
    label: '0;36',
    value: '0;1;36',
    title: '0;1;33;44',
    titleRight: '0;1;37;44',
    bar: '0;1;37;44',
    good: '0;1;32',
    bad: '0;1;31',
    warn: '0;1;33',
};

const STATE_SGR = {
    active: '0;32',
    suspended: SGR.warn,
    locked: SGR.bad,
    autolocked: SGR.bad,
    disabled: SGR.bad,
    inactive: SGR.dim,
};

//  One column per character on the callers' CP437 screens, whatever was typed
const inCp437 = c =>
    c >= ' ' && c !== '\x7f' && iconv.decode(iconv.encode(c, 'cp437'), 'cp437') === c;
const plain = text =>
    Array.from(String(text === undefined || text === null ? '' : text), c =>
        inCp437(c) ? c : '?'
    ).join('');

const fit = (text, width) => plain(text).slice(0, width).padEnd(width);
const fitRight = (text, width) => plain(text).slice(0, width).padStart(width);

const date = (value, format, none = '-') => {
    const m = moment(value || NaN);
    return m.isValid() ? m.format(format) : none;
};

//  The time only while the year goes without saying
const lastCall = value =>
    date(value, moment(value).isSame(moment(), 'year') ? 'MM/DD hh:mma' : 'MM/DD/YYYY', 'Never');

const number = value => parseInt(value, 10) || 0;

const duration = minutes =>
    minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;

const SORTS = [
    { name: 'member number', by: m => m.userId },
    { name: 'handle', by: m => m.userName.toLowerCase() },
    { name: 'last call', by: m => -(Date.parse(m.properties.last_login_timestamp) || 0) },
    { name: 'status', by: m => (m.state.key === 'active' ? 1 : 0) },
];

//  key, label, field of member_admin.FIELDS, what is shown, what is edited
const EDIT_FIELDS = [
    { key: '1', label: 'Handle', show: m => m.userName },
    { key: '2', label: 'Real name', field: 'realName', prop: 'real_name' },
    { key: '3', label: 'Location', field: 'location', prop: 'location' },
    { key: '4', label: 'Affiliation', field: 'affiliation', prop: 'affiliation' },
    { key: '5', label: 'Email', field: 'email', prop: 'email_address' },
    { key: '6', label: 'Web site', field: 'web', prop: 'web_address' },
    {
        key: '7',
        label: 'Birth date',
        field: 'birthdate',
        show: m => date(m.properties.birthdate, 'YYYY/MM/DD', ''),
    },
    { key: '8', label: 'Sex', field: 'sex', prop: 'sex' },
    {
        key: '9',
        label: 'Daily time',
        field: 'dailyTime',
        prop: 'time_minutes_per_day',
        show: m => {
            const set = m.properties.time_minutes_per_day;
            return number(set) > 0 ? `${number(set)} min a day` : 'No limit';
        },
    },
];

let SphinxMembersModule;

function getModuleClass() {
    if (SphinxMembersModule) {
        return SphinxMembersModule;
    }

    const { MenuModule } = core('menu_module.js');

    SphinxMembersModule = class extends MenuModule {
        constructor(options) {
            super(options);
            this.members = [];
            this.painted = [];
            this.index = 0;
            this.top = 0;
            this.sort = 0;
            this.filter = '';
            this.member = null; //  the one in the editor, else the list is up
            this.prompt = null;
            this.busy = false;
        }

        initSequence() {
            this.client.term.rawWrite(
                `${core('ansi_term.js').resetScreen()}\x1b[?25l`
            );
            this.input = this.client.captureInput(
                (ch, key) => this._onKey(ch, (key && key.name) || ''),
                { onMenuChange: 'drop' }
            );
            this._run(async () => {
                await this._load();
                this._draw();
                this.finishedLoading();
            });
            //  who is online changes by itself
            this.refresher = setInterval(() => {
                if (!this.busy && !this.prompt) {
                    this._run(() => this._reload());
                }
            }, REFRESH_MS);
        }

        leave() {
            clearInterval(this.refresher);
            this.client.releaseInput(this.input);
            this.client.term.rawWrite('\x1b[0m\x1b[?25h');
            super.leave();
        }

        //  Nothing may be drawn over these screens; the next menu shows it
        attemptInterruptNow(item, cb) {
            return cb(null, false);
        }

        //  One thing at a time: keys are ignored until |work| is done
        async _run(work) {
            this.busy = true;
            try {
                await work();
            } catch (err) {
                if (!(err instanceof admin.MemberError)) {
                    this.client.log.error(
                        { error: err.message, stack: err.stack },
                        'Member screen action failed'
                    );
                }
                this._say(err.message, SGR.bad);
            } finally {
                this.busy = false;
            }
        }

        // ---- Data -------------------------------------------------------

        async _load() {
            const selected = this._selected();
            const wanted = this.filter.toLowerCase();
            const by = SORTS[this.sort].by;
            const all = await admin.listMembers();
            this.total = all.length;
            this.members = all
                .filter(
                    m =>
                        !wanted ||
                        [
                            m.userName,
                            m.properties.real_name,
                            m.properties.location,
                            m.properties.email_address,
                        ].some(v => (v || '').toLowerCase().includes(wanted))
                )
                .sort((a, b) => (by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : a.userId - b.userId));

            const keep = selected
                ? this.members.findIndex(m => m.userId === selected.userId)
                : 0;
            this._select(keep < 0 ? this.index : keep);
        }

        async _reload() {
            await this._load();
            if (this.member) {
                const fresh = await admin.getMember(this.member.userId);
                if (!fresh) {
                    this._showList();
                    return this._say('That member no longer exists.', SGR.bad);
                }
                this.member = fresh;
            }
            this._draw();
        }

        _selected() {
            return this.members[this.index];
        }

        _select(index) {
            this.index = Math.max(0, Math.min(this.members.length - 1, index));
            if (this.index < this.top) {
                this.top = this.index;
            } else if (this.index >= this.top + LIST_ROWS) {
                this.top = this.index - LIST_ROWS + 1;
            }
            this.top = Math.max(0, Math.min(this.top, this.members.length - LIST_ROWS));
        }

        // ---- Drawing ----------------------------------------------------

        //  |parts|: [text, sgr] pairs. Only a row that changed is sent.
        _row(row, parts = []) {
            if (this.hasLeftMenu()) {
                return; //  an action finished after the SysOp hung up
            }
            let out = '';
            let width = 0;
            for (const [text, sgr] of parts) {
                const t = plain(text).slice(0, WIDTH - width);
                width += t.length;
                out += `\x1b[${sgr || SGR.text}m${t}`;
            }
            if (this.painted[row] !== out) {
                this.painted[row] = out;
                this.client.term.write(
                    `\x1b[${row};1H${out}\x1b[0m${width < WIDTH ? '\x1b[K' : ''}`
                );
            }
        }

        _clear() {
            this.painted = [];
            this.client.term.rawWrite(core('ansi_term.js').resetScreen());
        }

        _title(right) {
            this._row(1, [
                [fit(' THE SPHINX BBS', 40), SGR.title],
                [fitRight(`${right} `, 40), SGR.titleRight],
            ]);
        }

        _rule(row) {
            this._row(row, [[` ${'─'.repeat(78)}`, SGR.dim]]);
        }

        //  '[E] Edit   [Q] Quit' from 'E:Edit' ...
        _keys(row, ...keys) {
            const parts = [[' ']];
            for (const spec of keys) {
                const [, key, label] = /^([^:]+):(.*)$/.exec(spec);
                parts.push(['[', SGR.bracket], [key, SGR.key], [']', SGR.bracket]);
                parts.push([` ${label}  `, SGR.text]);
            }
            this._row(row, parts);
        }

        _say(text, sgr = SGR.good) {
            this.said = true;
            this._row(PROMPT_ROW, [[` ${text}`, sgr]]);
        }

        _unsay() {
            if (this.said) {
                this.said = false;
                [INFO_ROW, INFO_ROW + 1, PROMPT_ROW].forEach(row => this._row(row));
            }
        }

        _stateText(m) {
            if (m.state.key !== 'suspended') {
                return m.node ? `On node ${m.node}` : m.state.text;
            }
            const days = Math.ceil(m.state.until.diff(moment(), 'days', true));
            return `Suspended ${days}d`;
        }

        _stateSgr(m) {
            return m.node ? SGR.value : STATE_SGR[m.state.key];
        }

        _draw() {
            return this.member ? this._drawMember() : this._drawList();
        }

        _drawList() {
            this._title('MEMBERS');
            const count =
                this.members.length === this.total
                    ? `${this.total} member${this.total === 1 ? '' : 's'}`
                    : `${this.members.length} of ${this.total} members, matching "${this.filter}"`;
            this._row(2, [
                [` ${count}`, SGR.label],
                [`, by ${SORTS[this.sort].name}`, SGR.dim],
            ]);
            this._row(3, [
                [
                    ` ${fitRight('#', 3)} ${fit('Handle', 16)} ${fit('Real name', 15)} ` +
                        `${fit('Status', 13)} ${fit('Joined', 8)} ${fit('Last call', 12)} Calls`,
                    SGR.key,
                ],
            ]);
            this._rule(4);

            for (let i = 0; i < LIST_ROWS; ++i) {
                const m = this.members[this.top + i];
                if (!m) {
                    this._row(
                        LIST_TOP + i,
                        i === 0 ? [['  No members match. Press F to look again.', SGR.dim]] : []
                    );
                    continue;
                }
                const on = this.top + i === this.index;
                const c = sgr => (on ? SGR.bar : sgr);
                const p = m.properties;
                this._row(LIST_TOP + i, [
                    [` ${fitRight(m.userId, 3)} `, c(SGR.dim)],
                    [`${fit(m.userName, 16)} `, c(SGR.bright)],
                    [`${fit(p.real_name, 15)} `, c(SGR.text)],
                    [`${fit(this._stateText(m), 13)} `, c(this._stateSgr(m))],
                    [`${fit(date(p.account_created, 'MM/DD/YY'), 8)} `, c(SGR.text)],
                    [`${fit(lastCall(p.last_login_timestamp), 13)} `, c(SGR.text)],
                    [`${fitRight(number(p.login_count), 4)} `, c(SGR.text)],
                ]);
            }

            this._rule(LIST_TOP + LIST_ROWS);
            const more = this.members.length > LIST_ROWS;
            this._keys(
                LIST_TOP + LIST_ROWS + 1,
                'Up/Down:Choose',
                ...(more ? ['PgUp/PgDn:Page'] : []),
                'ENTER:Open and manage',
                'A:Add a member'
            );
            this._keys(
                LIST_TOP + LIST_ROWS + 2,
                'F:Find',
                'O:Order',
                'Q:Back to the menu'
            );
        }

        _drawMember() {
            const m = this.member;
            const p = m.properties;
            this._title('MANAGE MEMBER');
            const state =
                m.state.key === 'suspended'
                    ? `Suspended until ${admin.formatUntil(m.state.until)}`
                    : m.state.text;
            this._row(3, [
                [` ${m.userName}`, SGR.bright],
                [`   member #${m.userId}   `, SGR.dim],
                [state, STATE_SGR[m.state.key]],
            ]);
            this._rule(4);

            const facts = [
                ['Joined', date(p.account_created, 'MM/DD/YYYY')],
                ['Last call', date(p.last_login_timestamp, 'MM/DD/YYYY hh:mma', 'Never')],
                ['Calls', String(number(p.login_count))],
                ['Time online', duration(number(p.minutes_online_total_count))],
                [
                    'Door games',
                    `${number(p.door_run_total_count)} (${duration(number(p.door_run_total_minutes))})`,
                ],
                ['Posts / mail', `${number(p.post_count)} / ${number(p.mail_sent_count)}`],
                ['Groups', this._groups(m)],
                ['Right now', m.node ? `On node ${m.node}` : 'Not online'],
                ['', m.node ? m.activity : ''],
            ];
            EDIT_FIELDS.forEach((f, i) => {
                const value = f.show ? f.show(m) : p[f.prop];
                this._row(5 + i, [
                    [' [', SGR.bracket],
                    [f.key, SGR.key],
                    ['] ', SGR.bracket],
                    [fit(f.label, 12), SGR.label],
                    [`${fit(value, 29)} `, SGR.bright],
                    [` ${fit(facts[i][0], 13)}`, SGR.label],
                    [fit(facts[i][1], 18), SGR.text],
                ]);
            });

            this._rule(14);
            const lifted = m.state.key !== 'active';
            this._keys(
                15,
                `S:Suspend 1-${admin.MAX_SUSPEND_DAYS} days`,
                'L:Lock until lifted',
                ...(lifted ? ['U:Lift, let them back in'] : [])
            );
            this._keys(
                16,
                'P:New password',
                ...(m.node ? ['K:Disconnect'] : []),
                'D:Delete member'
            );
            this._keys(17, '1-9:Edit a field', 'Left/Right:Other members', 'Q:Back to the list');
            this._rule(18);
        }

        _groups(m) {
            const { dbs } = core('database.js');
            return dbs.user
                .prepare('SELECT group_name FROM user_group_member WHERE user_id = ? ORDER BY 1;')
                .all(m.userId)
                .map(r => r.group_name)
                .join(', ');
        }

        // ---- Prompts ----------------------------------------------------

        //
        //  A line of input on the bottom row; |info| is up to two lines above
        //  it. Resolves to the text, or null for ESC.
        //
        _ask(label, { initial = '', max = 60, info = [] } = {}) {
            return new Promise(resolve => {
                this._info(info);
                this.prompt = { label, value: plain(initial), max, resolve };
                this._drawPrompt();
            });
        }

        //  A yes or no question: only Y is yes
        _confirm(question, info = []) {
            return new Promise(resolve => {
                this._info(info);
                this.prompt = { label: `${question} (Y/N)`, value: '', yesNo: true, resolve };
                this._drawPrompt();
            });
        }

        _info(lines) {
            this.said = true;
            lines = lines.length === 1 ? ['', lines[0]] : lines; //  next to the prompt
            this._row(INFO_ROW, lines[0] ? [[` ${lines[0]}`, SGR.warn]] : []);
            this._row(INFO_ROW + 1, lines[1] ? [[` ${lines[1]}`, SGR.warn]] : []);
        }

        _drawPrompt() {
            const { label, value } = this.prompt;
            const room = WIDTH - label.length - 4;
            const shown = value.slice(-room); //  the end of a long value
            this._row(PROMPT_ROW, [
                [` ${label} `, SGR.value],
                [shown, SGR.bright],
            ]);
            this.client.term.rawWrite(
                `\x1b[${PROMPT_ROW};${label.length + 3 + shown.length}H\x1b[?25h`
            );
        }

        _answer(value) {
            const { resolve } = this.prompt;
            this.prompt = null;
            this.client.term.rawWrite('\x1b[?25l');
            this._info([]);
            this._row(PROMPT_ROW);
            resolve(value);
        }

        _onPromptKey(ch, name) {
            const p = this.prompt;
            if (name === 'escape') {
                return this._answer(p.yesNo ? false : null);
            }
            if (p.yesNo) {
                if (/^[yn]$/i.test(ch || '') || name === 'return') {
                    this._answer(/^y$/i.test(ch || ''));
                }
                return;
            }
            if (name === 'return') {
                return this._answer(p.value.trim());
            }
            if (name === 'backspace' || name === 'delete') {
                p.value = p.value.slice(0, -1);
            } else if (ch && ch.length === 1 && ch >= ' ' && ch !== '\x7f') {
                if (p.value.length >= p.max) {
                    return;
                }
                p.value += ch;
            } else {
                return;
            }
            this._drawPrompt();
        }

        // ---- Keys -------------------------------------------------------

        _onKey(ch, name) {
            if (this.prompt) {
                return this._onPromptKey(ch, name);
            }
            if (this.busy) {
                return;
            }
            this._unsay();
            const c = (ch || '').toUpperCase();
            return this.member ? this._onMemberKey(c, name) : this._onListKey(c, name);
        }

        _onListKey(c, name) {
            const page = {
                'up arrow': -1,
                'down arrow': 1,
                'page up': -LIST_ROWS,
                'page down': LIST_ROWS,
                home: -Infinity,
                end: Infinity,
            }[name];
            if (page) {
                this._select(this.index + page);
                return this._drawList();
            }
            if (name === 'return') {
                return this._selected() && this._open(this._selected());
            }
            if (name === 'escape' || c === 'Q') {
                return this.prevMenu(() => {});
            }
            switch (c) {
                case 'A':
                    return this._run(() => this._add());
                case 'F':
                    return this._run(() => this._find());
                case 'O':
                    this.sort = (this.sort + 1) % SORTS.length;
                    return this._run(() => this._reload());
            }
        }

        _onMemberKey(c, name) {
            if (name === 'escape' || c === 'Q') {
                return this._showList();
            }
            if (name === 'left arrow' || name === 'right arrow') {
                const step = name === 'left arrow' ? -1 : 1;
                const next = this.members[this.index + step];
                if (next) {
                    this._select(this.index + step);
                    this.member = next;
                    this._drawMember();
                }
                return;
            }
            const field = EDIT_FIELDS.find(f => f.key === c);
            const action = field
                ? () => this._edit(field)
                : {
                      S: () => this._suspend(),
                      L: () => this._lock(),
                      U: () => this._lift(),
                      P: () => this._password(),
                      K: () => this._kick(),
                      D: () => this._delete(),
                  }[c];
            return action && this._run(action);
        }

        _open(member) {
            this.member = member;
            this._clear();
            this._drawMember();
        }

        _showList() {
            this.member = null;
            this._clear();
            this._drawList();
        }

        // ---- Actions ----------------------------------------------------

        //  After an action: the screen as it is now, then what was done
        async _done(text, logText, sgr) {
            this.client.log.info(
                {
                    member: this.member && this.member.userName,
                    memberId: this.member && this.member.userId,
                },
                `SysOp: ${logText || text}`
            );
            await this._reload();
            this._say(text, sgr);
        }

        get me() {
            return this.client.user.userId;
        }

        async _find() {
            const text = await this._ask('Find:', {
                initial: this.filter,
                max: 32,
                info: ['Part of a handle, real name, location or email. Empty shows everyone.'],
            });
            if (text !== null) {
                this.filter = text;
                this.index = 0;
                await this._reload();
            }
        }

        async _add() {
            const userName = await this._ask('Handle:', {
                max: 16,
                info: ['A new account, ready to use. ESC stops.'],
            });
            if (!userName) {
                return;
            }
            await admin.validateNewMember({ userName });
            const realName = await this._ask('Real name:', {
                max: 32,
                info: [`${userName}: LORD and other doors know players by this name.`],
            });
            if (!realName) {
                return;
            }
            await admin.validateNewMember({ userName, realName });
            const typed = await this._ask('Password:', {
                max: 40,
                info: [`At least ${admin.passwordMin()} characters. Leave it empty to have one made up.`],
            });
            if (typed === null) {
                return;
            }
            const { userId, password } = await admin.createMember(
                { userName, realName, password: typed },
                this.client.session.uniqueId
            );
            this.client.log.info({ member: userName, memberId: userId }, 'SysOp: member added');
            this.filter = '';
            await this._load();
            this._select(this.members.findIndex(m => m.userId === userId));
            this._drawList();
            this._say(`${userName} is member #${userId}. Password: ${password}`);
        }

        async _edit(f) {
            const m = this.member;
            const name = m.userName;
            if (!f.field) {
                return this._rename();
            }
            const info = {
                realName: [
                    'LORD and other doors know players by real name. With a new one,',
                    `${name} starts over in those games. Their old character stays behind.`,
                ],
                birthdate: ['YYYY/MM/DD'],
                dailyTime: ['Minutes a day. 0 or empty is no limit.'],
            }[f.field];
            const old = f.prop ? m.properties[f.prop] || '' : f.show(m);
            const text = await this._ask(`${f.label}:`, {
                initial: old,
                max: admin.FIELDS[f.field].max,
                info,
            });
            if (text === null || text === old) {
                return;
            }
            await admin.setField(m.userId, f.field, text);
            return this._done(`${f.label} saved.`, `${f.label} changed`);
        }

        async _rename() {
            const m = this.member;
            const text = await this._ask('Handle:', {
                initial: m.userName,
                max: 16,
                info: [
                    'They log in with the new handle from now on. Doors that know players',
                    'by handle (Global War) take them for someone new.',
                ],
            });
            if (!text || text === m.userName) {
                return;
            }
            await admin.rename(m.userId, text);
            return this._done(`${m.userName} is now ${text}.`);
        }

        async _password() {
            const m = this.member;
            const typed = await this._ask('New password:', {
                max: 40,
                info: [
                    `At least ${admin.passwordMin()} characters. Leave it empty to have one made up. ESC stops.`,
                ],
            });
            if (typed === null) {
                return;
            }
            const password = await admin.setPassword(m.userId, typed);
            return this._done(`New password for ${m.userName}: ${password}`, 'password changed');
        }

        _onlineNote(m) {
            return m.node ? [`${m.userName} is on node ${m.node} and will be disconnected.`] : [];
        }

        async _suspend() {
            const m = this.member;
            admin.refuseSelf(m.userId, this.me, 'suspended');
            const text = await this._ask(
                `Suspend ${m.userName} for how many days (1-${admin.MAX_SUSPEND_DAYS})?`,
                {
                    max: 2,
                    info: [
                        //  15 days is LORD's own setting (LORDCFG)
                        "They can't log in until then. LORD deletes players after 15 days away.",
                        ...this._onlineNote(m),
                    ],
                }
            );
            if (!text) {
                return;
            }
            const days = /^\d+$/.test(text) ? parseInt(text, 10) : NaN;
            const { until } = await admin.suspend(m.userId, days, this.me);
            return this._done(
                `${m.userName} is suspended until ${admin.formatUntil(until)}.`,
                `suspended for ${days} day(s)`
            );
        }

        async _lock() {
            const m = this.member;
            admin.refuseSelf(m.userId, this.me, 'locked');
            if (
                !(await this._confirm(`Lock ${m.userName}?`, [
                    "They can't log in until you lift it.",
                    ...this._onlineNote(m),
                ]))
            ) {
                return;
            }
            await admin.lock(m.userId, this.me);
            return this._done(`${m.userName} is locked.`);
        }

        async _lift() {
            const m = this.member;
            if (m.state.key === 'active') {
                return this._say(`${m.userName} can already log in.`, SGR.text);
            }
            await admin.activate(m.userId);
            return this._done(`${m.userName} can log in again.`);
        }

        async _kick() {
            const m = this.member;
            admin.refuseSelf(m.userId, this.me, 'disconnected');
            if (!m.node) {
                return this._say(`${m.userName} isn't online.`, SGR.text);
            }
            if (!(await this._confirm(`Disconnect ${m.userName} from node ${m.node}?`))) {
                return;
            }
            const was = await admin.kick(m.userId, this.me);
            return this._done(
                was ? `${m.userName} is disconnected.` : `${m.userName} had already left.`
            );
        }

        async _delete() {
            const m = this.member;
            admin.refuseSelf(m.userId, this.me, 'deleted');
            const typed = await this._ask(`Type ${m.userName} to delete it for good:`, {
                max: 16,
                info: [
                    'The account and mail sent to it are erased. This cannot be undone.',
                    m.node
                        ? this._onlineNote(m)[0]
                        : 'Their posts, and their characters in the door games, stay.',
                ],
            });
            if (!typed) {
                return;
            }
            if (typed.toLowerCase() !== m.userName.toLowerCase()) {
                return this._say("That isn't the handle. Nothing was deleted.", SGR.text);
            }
            await admin.deleteMember(m.userId, this.me);
            this.client.log.info(
                { member: m.userName, memberId: m.userId },
                'SysOp: member deleted'
            );
            this.member = null;
            await this._load();
            this._clear();
            this._drawList();
            this._say(`${m.userName} is deleted.`);
        }
    };

    return SphinxMembersModule;
}

Object.defineProperty(exports, 'getModule', { enumerable: true, get: getModuleClass });
