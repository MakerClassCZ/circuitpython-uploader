'use strict';

const vscode = require('vscode');
const { findTracebackLinks } = require('./traceback');

const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

/**
 * Serial console as a pseudoterminal bound to a BoardConnection.
 * @param {import('./board').BoardConnection} board
 * @param {(name: string) => Promise<vscode.Uri|null>} resolveFile
 * @returns {{ terminal: vscode.Terminal, dispose(): void }}
 */
function createConsole(board, resolveFile) {
    const writeEmitter = new vscode.EventEmitter();
    let opened = false;
    let pending = '';
    let atLineStart = true;
    let decoder = new TextDecoder('utf-8');

    const write = (text) => {
        if (!text) return;
        atLineStart = /[\r\n]$/.test(text);
        if (opened) writeEmitter.fire(text);
        else pending += text;
    };

    const separator = (text) => {
        write((atLineStart ? '' : '\r\n') + DIM + text + RESET + '\r\n');
    };

    const onData = (buf) => write(decoder.decode(buf, { stream: true }));

    const onState = (state, detail) => {
        if (state === 'connected') {
            decoder = new TextDecoder('utf-8');
            separator(vscode.l10n.t('--- connected {0} ---', board.port ? board.port.path : ''));
        } else if (state === 'waiting' && detail === 'busy') {
            // first connect found the port held by another program
            separator(vscode.l10n.t('--- waiting for port {0}… ---', board.port ? board.port.path : ''));
        } else if (state === 'waiting') {
            separator(vscode.l10n.t('--- disconnected, waiting for the board… ---'));
        } else if (state === 'disconnected') {
            separator(vscode.l10n.t('--- disconnected ---'));
        }
    };

    board.on('data', onData);
    board.on('state', onState);

    const pty = {
        onDidWrite: writeEmitter.event,
        open: () => {
            opened = true;
            if (pending) {
                writeEmitter.fire(pending);
                pending = '';
            }
        },
        close: () => { opened = false; },
        handleInput: (data) => {
            board.write(data).catch(() => { /* port went away; reconnect handles it */ });
        },
    };

    const terminal = vscode.window.createTerminal({ name: 'CircuitPython', pty });
    if (board.state === 'connected') onState('connected');

    const linkProvider = vscode.window.registerTerminalLinkProvider({
        provideTerminalLinks: (context) => {
            if (context.terminal !== terminal) return [];
            return findTracebackLinks(context.line).map(l => ({
                startIndex: l.start,
                length: l.length,
                tooltip: vscode.l10n.t('Open {0} at line {1}', l.file, l.line),
                file: l.file,
                line: l.line,
            }));
        },
        handleTerminalLink: async (link) => {
            const uri = await resolveFile(link.file);
            if (!uri) {
                vscode.window.showWarningMessage(vscode.l10n.t('File {0} was not found in the workspace.', link.file));
                return;
            }
            const pos = new vscode.Position(Math.max(0, link.line - 1), 0);
            await vscode.window.showTextDocument(uri, { selection: new vscode.Range(pos, pos) });
        },
    });

    return {
        terminal,
        dispose() {
            board.off('data', onData);
            board.off('state', onState);
            linkProvider.dispose();
            terminal.dispose();
            writeEmitter.dispose();
        },
    };
}

module.exports = { createConsole };
