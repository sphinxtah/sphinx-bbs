/* jslint node: true */
'use strict';

//
//  The Sphinx BBS: small menu methods.
//
//  redraw   show the current menu again, with an empty command line. An
//           action of "@menu:mainMenu" on the main menu itself does not do
//           that: ENiGMA is already there, does nothing, and what was typed
//           stays in the (blank looking) field in front of the next command.
//
//  Mounted read-only at /enigma-bbs/mods/sphinx; referenced from menus as
//  @method:sphinx/sphinx_menu.js:redraw
//

exports.redraw = (callingMenu, formData, extraArgs, cb) => callingMenu.reload(cb);
