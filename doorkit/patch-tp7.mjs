#!/usr/bin/env node
//
//  patch-tp7.mjs — fix Turbo/Borland Pascal 7 CRT "Runtime error 200" in DOS
//  door executables so they run under fast emulators (dosemu2, v86, KVM).
//
//  Background: the CRT unit calibrates Delay() at start-up by counting a busy
//  loop for one 55 ms timer tick and dividing by 55. On any CPU much faster
//  than ~200 MHz the quotient overflows 16 bits, DIV faults, and the program
//  dies with "Runtime error 200 at xxxx:0091" before printing anything.
//
//  Two in-place patches, same length as the original code:
//    1. Calibration: NOT AX / NOT DX / MOV CX,55 / DIV CX
//         -> MOV AX,0FFFFh + NOPs           (no division, cannot fault)
//    2. Delay(ms): the busy loop is replaced by BIOS INT 15h AH=86h
//       ("wait CX:DX microseconds"), so delays are real time instead of
//       CPU-speed dependent, and an emulator can sleep instead of spinning.
//
//  Usage: node patch-tp7.mjs FILE.EXE [FILE.EXE ...]
//  Idempotent; writes FILE.EXE.orig before the first change. Exit code 0 if
//  every file is patched or needs no patch, 1 on error.
//

import fs from 'node:fs';

//  NOT AX; NOT DX; MOV CX,55; DIV CX   (followed by MOV [DelayCnt],AX)
const CALIBRATE = Buffer.from('F7D0F7D2B93700F7F1', 'hex');
const CALIBRATE_FIXED = Buffer.from('B8FFFF909090909090', 'hex');

//  Delay(ms: Word), TP7 CRT.ASM:
//    MOV BX,SP / MOV CX,SS:[BX+4] / JCXZ @@2 / MOV ES,[Seg0040] / XOR DI,DI
//    MOV BL,ES:[DI] / @@1: MOV AX,[DelayCnt] / XOR DX,DX / CALL DelayLoop
//    LOOP @@1 / @@2: RETF 2
const DELAY_RE = /\x8b\xdc\x36\x8b\x4f\x04\xe3\x13\x8e\x06..\x33\xff\x26\x8a\x1d\xa1..\x33\xd2\xe8\x05\x00\xe2\xf6\xca\x02\x00/gs;

//  Replacement (30 bytes):
//    MOV BX,SP / MOV AX,SS:[BX+4] / MOV CX,1000 / MUL CX     ; DX:AX = us
//    MOV CX,DX / MOV DX,AX / MOV AH,86h / INT 15h / RETF 2 / NOP x8
const DELAY_FIXED = Buffer.from(
    '8BDC' + '368B4704' + 'B9E803' + 'F7E1' + '8BCA' + '8BD0' + 'B486' + 'CD15' + 'CA0200' + '9090909090909090',
    'hex'
);
if (DELAY_FIXED.length !== 30) throw new Error('internal: replacement length');

function findAll(buf, needle) {
    const out = [];
    let i = buf.indexOf(needle);
    while (i !== -1) {
        out.push(i);
        i = buf.indexOf(needle, i + 1);
    }
    return out;
}

export function patchBuffer(buf) {
    const report = { calibrate: 0, delay: 0, alreadyPatched: false };
    for (const at of findAll(buf, CALIBRATE)) {
        CALIBRATE_FIXED.copy(buf, at);
        report.calibrate++;
    }
    const latin = buf.toString('latin1');
    for (const m of latin.matchAll(DELAY_RE)) {
        DELAY_FIXED.copy(buf, m.index);
        report.delay++;
    }
    if (report.calibrate === 0 && report.delay === 0) {
        report.alreadyPatched =
            findAll(buf, CALIBRATE_FIXED).length > 0 && findAll(buf, DELAY_FIXED).length > 0;
    }
    return report;
}

function main(files) {
    let failed = false;
    for (const file of files) {
        try {
            const buf = fs.readFileSync(file);
            const r = patchBuffer(buf);
            if (r.calibrate || r.delay) {
                if (r.calibrate !== r.delay) {
                    console.warn(`[patch-tp7] ${file}: unusual layout (calibration x${r.calibrate}, Delay x${r.delay}); patching what was found`);
                }
                if (!fs.existsSync(`${file}.orig`)) fs.copyFileSync(file, `${file}.orig`);
                fs.writeFileSync(file, buf);
                console.log(`[patch-tp7] ${file}: patched (calibration x${r.calibrate}, Delay x${r.delay})`);
            } else if (r.alreadyPatched) {
                console.log(`[patch-tp7] ${file}: already patched`);
            } else {
                console.log(`[patch-tp7] ${file}: no TP7 CRT code found (nothing to do)`);
            }
        } catch (e) {
            console.error(`[patch-tp7] ${file}: ${e.message}`);
            failed = true;
        }
    }
    process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
    if (process.argv.length < 3) {
        console.error('usage: node patch-tp7.mjs FILE.EXE [...]');
        process.exit(1);
    }
    main(process.argv.slice(2));
}
