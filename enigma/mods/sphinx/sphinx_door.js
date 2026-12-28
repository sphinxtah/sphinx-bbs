/* jslint node: true */
'use strict';

//
//  The Sphinx BBS: local doors that the SysOp can break into for a chat.
//
//  ENiGMA's own door module (abracadabra) has no idea that something else can
//  take over the caller's screen. When the SysOp presses B on the WFC while a
//  caller is in a door, stock ENiGMA opens the chat on top of the running
//  door: the door keeps drawing over it, everything typed to the SysOp is
//  also played into the game, and leaving the chat starts the door a second
//  time next to the first one.
//
//  This module is abracadabra plus a pause. While another menu is in front:
//    - the caller's keys do not reach the door
//    - the door keeps running and its output goes to a screen model only.
//      It is not held back: a door that is blocked on output could sit on a
//      file lock and stall the other players of a multi-node game.
//  When the caller comes back, the same door session carries on where it was,
//  with its screen redrawn. A door that ended meanwhile (its own idle limit,
//  say) goes back to the Doors menu instead.
//
//  Used by the generated Doors menu (doorkit/install-doors.mjs) as
//  module: @userModule:sphinx/sphinx_door, with abracadabra's own config.
//  Mounted read-only at /enigma-bbs/mods/sphinx.
//

const { AnsiScreen } = require('./ansi_screen.js');

exports.moduleInfo = {
    name: 'Sphinx Door',
    desc: 'Local doors that can be paused for SysOp chat',
    author: 'The Sphinx BBS',
    packageName: 'co.thesphinx.door',
};

//  core modules are required on use: ENiGMA requires every mod at startup,
//  before its configuration is loaded
const core = name => require(`../../core/${name}`);

//
//  One run of a door. Outlives the menu module that started it: each return
//  to a menu makes a new module instance, which takes the run over.
//
class DoorRun {
    constructor(starter) {
        this.starter = starter; //  the module whose runDoor() owns the exit handler
        this.owner = starter; //  the module that is, or will be, on screen
        this.client = starter.client;
        this.door = starter.doorInstance;
        this.paused = false;
        this.exited = false;
        this.screen = new AnsiScreen(
            this.client.term.termWidth,
            this.client.term.termHeight
        );
        this._onDisconnect = this._onDisconnect.bind(this);
        this._hook();
    }

    get conn() {
        return this._conn;
    }

    _hook() {
        const door = this.door;
        const { decode } = require('iconv-lite');

        const toCaller = door.doorDataHandler;
        door.doorDataHandler = data => {
            try {
                //  as the caller gets it: ENiGMA sends an LF as CR LF
                const text = decode(data, door.encoding || 'cp437');
                this.screen.write(
                    this.client.term.convertLF ? text.replace(/\n/g, '\r\n') : text
                );
            } catch (e) {
                this.client.log.warn({ error: e.message }, 'Door screen model failed');
            }
            if (!this.paused) {
                return toCaller.call(door, data);
            }
        };

        //  The door connects a moment after it is started, possibly with the
        //  chat already up; Door then pipes the caller's keys to it.
        Object.defineProperty(door, 'doorSockConn', {
            configurable: true,
            get: () => this._conn,
            set: conn => {
                this._conn = conn;
                process.nextTick(() => this.paused && this._holdKeys());
            },
        });

        const run = door.run;
        door.run = (exeInfo, cb) =>
            run.call(door, exeInfo, err => {
                this._exit();
                return cb(err);
            });
    }

    _holdKeys() {
        const output = this.client.term.output;
        if (output && this._conn) {
            output.unpipe(this._conn);
            output.resume(); //  the last unpipe() stops the stream
        }
    }

    pause() {
        if (this.paused || this.exited) {
            return;
        }
        this.paused = true;
        this._holdKeys();

        const Events = core('events.js');
        Events.on(Events.getSystemEvents().ClientDisconnected, this._onDisconnect);
        this.client.log.info({ door: this.starter.config.name }, 'Door paused');
    }

    resume() {
        this._stopWaiting();
        this.paused = false;
        const { term } = this.client;
        term.writeDoorOutput(`\x1b[?25h${this.screen.render()}`, false);
        if (term.output && this._conn) {
            term.output.pipe(this._conn);
        }
        this.client.log.info({ door: this.starter.config.name }, 'Door resumed');
    }

    _stopWaiting() {
        const Events = core('events.js');
        Events.removeListener(
            Events.getSystemEvents().ClientDisconnected,
            this._onDisconnect
        );
    }

    //  Hung up during the chat. The caller's stream is not connected to the
    //  door now, so nothing else tells the door that carrier is lost.
    _onDisconnect(evt) {
        if (evt && evt.client === this.client) {
            this._stopWaiting();
            if (this._conn) {
                this._conn.end();
            }
        }
    }

    //  Before abracadabra's own exit handler
    _exit() {
        this.exited = true;
        this._stopWaiting();
        if (this.paused) {
            //  That handler would clear up the caller's screen and leave the
            //  menu, but the chat has both. Without a terminal it does the
            //  bookkeeping only (door statistics, node count, drop file).
            this.starter.client = Object.create(this.client, {
                term: { value: { output: null } },
            });
        }
    }
}

let SphinxDoorModule;

function getModuleClass() {
    if (SphinxDoorModule) {
        return SphinxDoorModule;
    }

    const AbracadabraModule = core('abracadabra.js').getModule;

    SphinxDoorModule = class extends AbracadabraModule {
        //  abracadabra is ready to start the door
        finishedLoading() {
            if (this.hasLeftMenu()) {
                //  the chat came first; the door starts when they are back
                if (this.doorInstance.sockServer) {
                    this.doorInstance.sockServer.close();
                }
                return;
            }
            if ('socket' === this.doorIo) {
                this.doorRun = new DoorRun(this);
            }
            return super.finishedLoading();
        }

        initSequence() {
            if (!this.doorRun) {
                return super.initSequence();
            }
            this.doorRun.owner = this;
            if (this.doorRun.exited) {
                return setImmediate(() => this.autoNextMenu(() => {}));
            }
            return this.doorRun.resume();
        }

        //  The menu stack asks for this on the way to another menu, and gives
        //  it to the new instance it makes on the way back
        getSaveState() {
            if (this.doorRun && !this.doorRun.exited) {
                return { doorRun: this.doorRun };
            }
        }

        restoreSavedState(savedState) {
            this.doorRun = savedState && savedState.doorRun;
        }

        leave() {
            super.leave();
            if (this.doorRun && !this.client.clientEnded) {
                this.doorRun.pause();
            }
        }

        //  A step that was still waiting when the chat came up (the "door is
        //  full" pause, say) must not take the caller out of the chat
        prevMenu(cb) {
            if (this.hasLeftMenu()) {
                return cb ? cb(null) : undefined;
            }
            return super.prevMenu(cb);
        }

        //  Called by the exit handler of the instance that started the door
        autoNextMenu(cb) {
            const owner = this.doorRun && this.doorRun.owner;
            if (owner && owner !== this) {
                return owner.autoNextMenu(cb);
            }
            return super.autoNextMenu(cb);
        }
    };

    return SphinxDoorModule;
}

Object.defineProperty(exports, 'getModule', { enumerable: true, get: getModuleClass });
