/* jslint node: true */
'use strict';

//
//  The Sphinx BBS: one-screen login.
//
//  The login art (LOGIN.ANS) carries the handle and password fields itself,
//  so there is no login / apply matrix. This menu method is the form's
//  submit action (sphinxLogin in config/menus/sphinx-login.hjson):
//
//    NEW / APPLY (users.newUserNames)   -> the new user application
//    OFF / BYE (config.logoffNames)     -> hang up
//    a handle, Enter                    -> on to the password field
//    handle + password                  -> log in
//    wrong handle or password           -> say so on %TL3, clear, try again
//
//  Failures other than a wrong password (too many tries, locked, disabled,
//  inactive, banned name) follow the stock login. A duplicate web login
//  can offer to resume that caller's existing node after authentication.
//
//  A member the SysOp has suspended is told until when (member_admin.js); a
//  suspension that has run out is lifted here, before the login.
//
//  Mounted read-only at /enigma-bbs/mods/sphinx; referenced from menus as
//  @method:sphinx/sphinx_login.js:submit
//

const _ = require('lodash');
const memberAdmin = require('./member_admin.js');
const { offerResume } = require('./session_resume.js');

//  core modules are required on use: ENiGMA requires every mod at startup,
//  before its configuration is loaded
const core = name => require(`../../core/${name}`);

const MciViewIds = {
    username: 1,
    password: 2,
    status: 3,
};

exports.submit = function submit(callingMenu, formData, extraArgs, cb) {
    cb = cb || _.noop;

    const Config = core('config.js').get;
    const systemMethods = core('system_menu_method.js');
    const { ErrorReasons } = core('enig_error.js');
    const { userLogin } = core('user_login.js');

    const conf = _.get(callingMenu, 'menuConfig.config', {});
    const vc = _.get(callingMenu, 'viewControllers.menu');
    const view = id => (vc ? vc.getView(id) : null);
    const status = text => {
        const v = view(MciViewIds.status);
        if (v) {
            v.setText(text || '');
        }
    };
    const focus = id => {
        if (vc && view(id)) {
            vc.switchFocus(id);
        }
    };

    const value = formData.value || {};
    const username = String(value.username || '').trim();
    const password = String(value.password || '');
    const lower = username.toLowerCase();

    if (!username) {
        focus(MciViewIds.username);
        return cb(null);
    }

    const newUserNames = (Config().users.newUserNames || []).map(n => n.toLowerCase());
    if (newUserNames.includes(lower)) {
        return callingMenu.gotoMenu(conf.newUserMenu || 'newUserApplicationPre', cb);
    }

    const logoffNames = (conf.logoffNames || ['off', 'bye']).map(n => n.toLowerCase());
    if (logoffNames.includes(lower)) {
        return systemMethods.logoff(callingMenu, {}, {}, cb);
    }

    if (!password) {
        status(conf.passwordHint || '');
        focus(MciViewIds.password);
        return cb(null);
    }

    const tryAgain = text => {
        status(text);
        const passView = view(MciViewIds.password);
        const userView = view(MciViewIds.username);
        if (passView) {
            passView.setText('');
        }
        if (userView) {
            userView.setText('');
        }
        focus(MciViewIds.username);
        return cb(null);
    };

    const logIn = () =>
        userLogin(callingMenu.client, username, password, loginDone);

    const loginDone = err => {
        if (!err) {
            return systemMethods.enterOrKick(callingMenu, cb);
        }

        const gotoOrLogoff = menu =>
            menu
                ? callingMenu.gotoMenu(menu, cb)
                : systemMethods.logoff(callingMenu, {}, {}, cb);

        switch (err.reasonCode) {
            case ErrorReasons.ClientEnded:
                return cb(null); //  the caller is gone

            case ErrorReasons.AlreadyLoggedIn:
                if (offerResume(callingMenu.client, {
                    User: core('user.js'),
                    P: core('user_property.js'),
                    clients: core('client_connections.js').clientConnections,
                    verifyOTP: core('user_2fa_otp.js').verifyFactor2_OTP,
                }, cb)) return;
                return gotoOrLogoff(conf.tooNodeMenu);

            case ErrorReasons.NotAllowed:
                return systemMethods.logoff(callingMenu, {}, {}, cb);

            case ErrorReasons.TooMany:
            case ErrorReasons.Disabled:
            case ErrorReasons.Inactive:
            case ErrorReasons.Locked:
                return gotoOrLogoff(conf[err.reasonCode.toLowerCase()]);
        }

        //  wrong handle or password: say so, clear both, start over
        return tryAgain(
            conf.badLoginText || '|12Unknown handle or wrong password. Try again.'
        );
    };

    memberAdmin
        .checkSuspension(username)
        .catch(err => {
            //  the login itself still refuses a suspended account
            callingMenu.client.log.warn({ error: err.message }, 'Suspension check failed');
            return null;
        })
        //  setImmediate: an error in the login is not this promise's to swallow
        .then(until =>
            setImmediate(() => {
                if (callingMenu.client.clientEnded) {
                    return cb(null);
                }
                return until
                    ? tryAgain(`|12Suspended until ${memberAdmin.formatUntil(until)}.`)
                    : logIn();
            })
        );
};
