const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const { exec } = require('child_process');
const { promisify } = require('util');
const { findDrives, readBootOut, matchDrives, readParentPrefixes } = require('./detect');
const { loadSerialport, listPorts } = require('./transport/serial');
const { BoardConnection } = require('./board');
const { choosePort, describePort, portLists } = require('./portChoice');
const { createConsole } = require('./console');

const execAsync = promisify(exec);

const CONFIG = 'circuitpython-uploader';

let board = null;          // BoardConnection, created on first console use
let consoleHandle = null;  // { terminal, dispose } while the console terminal exists
let statusBar = null;
let serialWarned = false;
let connecting = null;     // in-flight port resolution + connect
const uploadedFiles = new Map(); // name on the device -> local Uri, this session

/** Settings are written to the workspace when one is open, else globally. */
function configTarget() {
    return vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length
        ? vscode.ConfigurationTarget.Workspace
        : vscode.ConfigurationTarget.Global;
}

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
    console.log('CircuitPython Uploader is now active!');

    // Command for setting device path
    let setPathCmd = vscode.commands.registerCommand('circuitpython-uploader.setPath', async () => {
        const config = vscode.workspace.getConfiguration(CONFIG);
        const currentPath = config.get('devicePath') || '';

        const newPath = await vscode.window.showInputBox({
            prompt: vscode.l10n.t('Enter CircuitPython device path'),
            placeHolder: os.platform() === 'win32' ? 'D:' : '/mnt/circuitpy',
            value: currentPath
        });

        if (newPath !== undefined) {
            await config.update('devicePath', newPath, configTarget());
            vscode.window.showInformationMessage(vscode.l10n.t('Device path set to: {0}', newPath));
        }
    });

    // Command for auto-detecting device
    let autoDetectCmd = vscode.commands.registerCommand('circuitpython-uploader.autoDetect', async () => {
        const selectedDevice = await selectDevice(vscode.l10n.t('Select CircuitPython device:'), true);
        if (!selectedDevice) return;

        const config = vscode.workspace.getConfiguration(CONFIG);
        await config.update('devicePath', selectedDevice.path, configTarget());

        if (selectedDevice.info) {
            vscode.window.showInformationMessage(vscode.l10n.t(
                'Device set to: {0} (v{1}) at {2}',
                selectedDevice.info.board, selectedDevice.info.version, selectedDevice.path
            ));
        } else {
            vscode.window.showInformationMessage(vscode.l10n.t('Device set to: {0}', selectedDevice.path));
        }
    });

    // Command for uploading file
    let uploadCmd = vscode.commands.registerCommand('circuitpython-uploader.upload', async () => {
        await uploadFile('code.py');
    });

    // Command for uploading file with original filename
    let uploadAsFilenameCmd = vscode.commands.registerCommand('circuitpython-uploader.uploadAsFilename', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage(vscode.l10n.t('Please open a Python file to upload'));
            return;
        }

        const originalFilename = path.basename(editor.document.fileName);
        await uploadFile(originalFilename);
    });

    // Command for fixing libraries
    let fixLibsCmd = vscode.commands.registerCommand('circuitpython-uploader.fixLibs', async () => {
        await fixLibraries();
    });

    // Command for uploading single library
    let uploadLibCmd = vscode.commands.registerCommand('circuitpython-uploader.uploadLib', async () => {
        await uploadSingleLibrary();
    });

    // Command for showing device info
    let showInfoCmd = vscode.commands.registerCommand('circuitpython-uploader.showInfo', async () => {
        const config = vscode.workspace.getConfiguration(CONFIG);
        let devicePath = config.get('devicePath');

        if (!devicePath || !fs.existsSync(devicePath)) {
            devicePath = await selectDevice(vscode.l10n.t('Select device to show info:'));
            if (!devicePath) return;
        }

        const info = readBootOut(devicePath);

        if (info) {
            // Use Output Channel for cross-platform compatibility
            const outputChannel = vscode.window.createOutputChannel('CircuitPython Device Info');
            outputChannel.clear();
            outputChannel.show();

            const infoText = vscode.l10n.t(
                'CircuitPython Device Information\nVersion: {0}\nBoard: {1}\nDevice Path: {2}',
                info.version, info.board, devicePath
            );

            outputChannel.appendLine(infoText);

            // Also show a quick notification
            vscode.window.showInformationMessage(vscode.l10n.t(
                'Device Info: {0} (v{1}) - Check Output Panel for details', info.board, info.version
            ));
        } else {
            vscode.window.showWarningMessage(vscode.l10n.t('No version info found at {0}', devicePath));
        }
    });

    let openConsoleCmd = vscode.commands.registerCommand('circuitpython-uploader.openConsole', async () => {
        await openConsole(false);
    });

    let selectPortCmd = vscode.commands.registerCommand('circuitpython-uploader.selectPort', async () => {
        await selectPortCommand();
    });

    statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    statusBar.command = 'circuitpython-uploader.openConsole';
    statusBar.tooltip = vscode.l10n.t('Open CircuitPython serial console');
    updateStatusBar();
    // Shown only for CircuitPython work: a CIRCUITPY drive, a code.py in the workspace, or console use.
    // findDrives() scans the drives synchronously: run it after activation returns.
    setTimeout(() => findDrives().then((drives) => { if (drives.length) revealStatusBar(); }, () => {}), 0);
    vscode.workspace.findFiles('**/code.py', '**/node_modules/**', 1)
        .then((found) => { if (found.length) revealStatusBar(); }, () => {});

    const closeWatch = vscode.window.onDidCloseTerminal((t) => {
        if (consoleHandle && t === consoleHandle.terminal) {
            consoleHandle.dispose();
            consoleHandle = null;
            if (board) board.disconnect(); // free the port for other programs
        }
    });

    context.subscriptions.push(setPathCmd, autoDetectCmd, uploadCmd, uploadAsFilenameCmd, fixLibsCmd, uploadLibCmd, showInfoCmd,
        openConsoleCmd, selectPortCmd, statusBar, closeWatch);
}

/**
 * True when the serial stack loaded; otherwise warns once per session.
 */
function serialAvailable() {
    const { error } = loadSerialport();
    if (!error) return true;
    if (!serialWarned) {
        serialWarned = true;
        vscode.window.showWarningMessage(vscode.l10n.t(
            'Serial console is unavailable: {0}. Uploading to the CIRCUITPY drive still works.', error.message
        ));
    }
    return false;
}

function revealStatusBar() {
    if (statusBar) statusBar.show();
}

function updateStatusBar() {
    if (!statusBar) return;
    statusBar.text = board && board.state === 'connected' && board.port
        ? `$(plug) ${board.port.path}`
        : '$(debug-disconnect) CircuitPython';
}

function showOpenError(err, port) {
    const portPath = (err && err.port && err.port.path) || (port && port.path) || '';
    switch (err && err.kind) {
        case 'busy':
            vscode.window.showWarningMessage(vscode.l10n.t(
                'Port {0} is used by another program (Thonny, Mu, another VS Code window?). Close it and the console connects automatically.',
                portPath
            ));
            break;
        case 'permission':
            vscode.window.showErrorMessage(vscode.l10n.t(
                'No permission to open {0}. Run: sudo usermod -aG dialout $USER — then log out and back in.', portPath
            ));
            break;
        case 'missing':
            showNoPort();
            break;
        default:
            vscode.window.showErrorMessage(vscode.l10n.t('Cannot open {0}: {1}', portPath, (err && err.message) || ''));
    }
}

function showNoPort() {
    vscode.window.showWarningMessage(vscode.l10n.t(
        'No CircuitPython serial port found. Is the board connected with a data USB cable?'
    ));
}

function getBoard() {
    if (!board) {
        board = new BoardConnection();
        board.on('state', updateStatusBar);
        board.on('error', (err) => showOpenError(err));
    }
    return board;
}

/** Local file for a traceback file name. */
async function resolveFile(name) {
    const base = path.posix.basename(String(name).replace(/\\/g, '/'));
    const uploaded = uploadedFiles.get(base);
    if (uploaded) return uploaded;
    const found = await vscode.workspace.findFiles('**/' + base, '**/node_modules/**', 1);
    return found.length ? found[0] : null;
}

/**
 * Port to connect to: setting, pairing, or the user's pick (remembered).
 * @returns {Promise<object|null|undefined>} undefined when the user cancelled the pick
 */
async function resolvePort() {
    const config = vscode.workspace.getConfiguration(CONFIG);
    const [ports, drives] = await Promise.all([listPorts(), findDrives()]);
    const matches = matchDrives(drives, ports, await readParentPrefixes(ports));
    const choice = choosePort({
        setting: config.get('serialPort'), ports, drives, matches, drive: config.get('devicePath')
    });
    if (choice.port || !choice.candidates.length) return choice.port;

    const picked = await vscode.window.showQuickPick(
        choice.candidates.map(c => ({ label: c.port.path, description: c.description, port: c.port })),
        { placeHolder: vscode.l10n.t('Select the serial port of your board') }
    );
    if (!picked) return undefined;
    await config.update('serialPort', picked.port.path, configTarget());
    return picked.port;
}

/**
 * Show the console and connect it when it is not connected yet.
 * @param {boolean} preserveFocus keep the editor focused (after upload)
 * @param {boolean} [quiet] after upload: no message when there is no port
 */
async function openConsole(preserveFocus, quiet = false) {
    revealStatusBar();
    if (!serialAvailable()) return;
    const b = getBoard();
    const show = () => {
        if (!consoleHandle) consoleHandle = createConsole(b, resolveFile);
        consoleHandle.terminal.show(preserveFocus);
    };
    // An existing console is shown at once; a new one only when there is a port for it.
    if (consoleHandle || b.state !== 'disconnected') show();
    if (b.state !== 'disconnected' || connecting) return;

    connecting = (async () => {
        const port = await resolvePort();
        if (port === undefined) return;
        if (!port) {
            if (!quiet) showNoPort();
            return;
        }
        show();
        try {
            await b.connect(port);
        } catch (err) {
            showOpenError(err, port);
        }
    })();
    try {
        await connecting;
    } finally {
        connecting = null;
    }
}

async function selectPortCommand() {
    revealStatusBar();
    if (!serialAvailable()) return;
    const config = vscode.workspace.getConfiguration(CONFIG);
    const [ports, drives] = await Promise.all([listPorts(), findDrives()]);
    const { known, other } = portLists(ports);
    if (!known.length && !other.length) {
        showNoPort();
        return;
    }
    const matches = matchDrives(drives, ports, await readParentPrefixes(ports));
    const item = (p) => ({ label: p.path, description: describePort(p, matches, drives), port: p });
    const auto = { label: vscode.l10n.t('Automatic'), description: vscode.l10n.t('Pick the board automatically'), port: null };
    const items = [auto, ...known.map(item)];
    if (other.length) {
        items.push({ label: vscode.l10n.t('Other serial ports'), kind: vscode.QuickPickItemKind.Separator });
        items.push(...other.map(item));
    }
    const picked = await vscode.window.showQuickPick(items, {
        placeHolder: vscode.l10n.t('Select the serial port of your board')
    });
    if (!picked) return;
    await config.update('serialPort', picked.port ? picked.port.path : '', configTarget());

    // Reconnect an open console to the new choice.
    if (consoleHandle && board) {
        await board.disconnect();
        await openConsole(false);
    }
}

/**
 * Write text to a file and flush it to the drive.
 */
function writeFileFlushed(targetPath, text) {
    const fd = fs.openSync(targetPath, 'w');
    try {
        fs.writeSync(fd, Buffer.from(text, 'utf8'));
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }
}

/**
 * Upload file to CircuitPython device
 * @param {string} targetFilename - Name of the file on the device (e.g., 'code.py' or original filename)
 */
async function uploadFile(targetFilename) {
    revealStatusBar();
    const editor = vscode.window.activeTextEditor;

    if (!editor || editor.document.languageId !== 'python') {
        vscode.window.showErrorMessage(vscode.l10n.t('Please open a Python file to upload'));
        return;
    }

    const config = vscode.workspace.getConfiguration(CONFIG);
    let devicePath = config.get('devicePath');

    // If no path configured, try to detect
    if (!devicePath) {
        devicePath = await selectDevice(vscode.l10n.t('Select target device:'));
        if (!devicePath) return;
    }

    // Check if path exists
    if (!fs.existsSync(devicePath)) {
        vscode.window.showErrorMessage(vscode.l10n.t('Device path does not exist: {0}', devicePath));
        return;
    }

    const targetPath = path.join(devicePath, targetFilename);

    try {
        // Save current file first
        await editor.document.save();

        // Create backup if enabled and target file exists (will be overwritten)
        if (config.get('createBackup', true) && fs.existsSync(targetPath)) {
            await createBackup(targetPath);
        }

        // Write file to device
        writeFileFlushed(targetPath, editor.document.getText());
        uploadedFiles.set(targetFilename, editor.document.uri);

        vscode.window.showInformationMessage(vscode.l10n.t('Uploaded as {0} to {1}', targetFilename, devicePath));

    } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t('Upload failed: {0}', error.message));
        return;
    }

    if (config.get('openConsoleOnUpload', true)) {
        openConsole(true, true).catch((err) => console.error('Console failed:', err));
    }
}

/**
 * Select device from detected devices
 */
async function selectDevice(placeHolder, returnDevice = false) {
    const devices = await findDrives();

    if (devices.length === 0) {
        vscode.window.showWarningMessage(vscode.l10n.t('No CircuitPython device detected.'));
        return null;
    }

    if (devices.length === 1) {
        if (returnDevice) {
            return devices[0];
        } else {
            return devices[0].path;
        }
    }

    // Multiple devices - ask user
    const items = devices.map(device => ({
        label: path.basename(device.path) || device.path,
        description: device.info ? `v${device.info.version} - ${device.info.board}` : device.path,
        detail: device.path,
        path: device.path,
        device: device
    }));

    const selected = await vscode.window.showQuickPick(items, {
        placeHolder: placeHolder,
        matchOnDescription: true,
        matchOnDetail: true
    });

    if (!selected) return null;

    return returnDevice ? selected.device : selected.path;
}

/**
 * Create backup of current code.py
 */
async function createBackup(targetPath) {
    try {
        // Create backup directory
        const backupDir = path.join(os.tmpdir(), 'circuitpy-backups');
        if (!fs.existsSync(backupDir)) {
            fs.mkdirSync(backupDir, { recursive: true });
        }
        
        // Create timestamped backup
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
        const backupPath = path.join(backupDir, `code.py.${timestamp}.bak`);
        
        // Copy file
        const content = fs.readFileSync(targetPath, 'utf8');
        fs.writeFileSync(backupPath, content, 'utf8');
        
        console.log(`Backup created: ${backupPath}`);
        
    } catch (error) {
        console.error('Backup failed:', error);
    }
}

/**
 * Known library dependencies
 */
const LIBRARY_DEPENDENCIES = {
    'adafruit_asyncio': ['adafruit_ticks']
};

/**
 * Internal/built-in CircuitPython modules that should not be installed from the bundle.
 */
const INTERNAL_MODULES = new Set([
    'adafruit_bus_device', 'adafruit_pixelbuf', 'aesio', 'alarm', 'analogbufio',
    'analogio', 'array', 'atexit', 'audiobusio', 'audiocore', 'audiomixer',
    'audiomp3', 'audiopwmio', 'binascii', 'bitbangio', 'bitmapfilter',
    'bitmaptools', 'bitops', 'board', 'builtins', 'busdisplay', 'busio',
    'codeop', 'collections', 'countio', 'digitalio', 'displayio',
    'epaperdisplay', 'errno', 'floppyio', 'fontio', 'fourwire', 'framebufferio',
    'getpass', 'gifio', 'hashlib', 'i2cdisplaybus', 'i2ctarget', 'imagecapture',
    'io', 'jpegio', 'json', 'keypad', 'keypad_demux', 'locale', 'lvfontio',
    'math', 'memorymap', 'microcontroller', 'msgpack', 'neopixel_write', 'nvm',
    'onewireio', 'os', 'paralleldisplaybus', 'picodvi', 'pulseio', 'pwmio',
    'qrio', 'rainbowio', 'random', 're', 'rgbmatrix', 'rotaryio', 'rp2pio',
    'rtc', 'sdcardio', 'select', 'sharpdisplay', 'storage', 'struct',
    'supervisor', 'synthio', 'sys', 'terminalio', 'tilepalettemapper', 'time',
    'touchio', 'traceback', 'ulab', 'usb', 'usb_cdc', 'usb_hid', 'usb_host',
    'usb_midi', 'usb_video', 'vectorio', 'warnings', 'watchdog', 'zlib'
]);

/**
 * Extract ZIP file using system tools
 */
async function extractZip(zipPath, destDir) {
    // Clean destination directory
    if (fs.existsSync(destDir)) {
        fs.rmSync(destDir, { recursive: true, force: true });
    }
    fs.mkdirSync(destDir, { recursive: true });
    
    try {
        const platform = os.platform();
        
        if (platform === 'win32') {
            // Windows - use tar (available from Windows 10)
            const command = `tar -xf "${zipPath}" -C "${destDir}"`;
            await execAsync(command);
        } else {
            // macOS and Linux - use unzip
            const command = `unzip -q "${zipPath}" -d "${destDir}"`;
            await execAsync(command);
        }
        
    } catch (error) {
        throw new Error(`Failed to extract ZIP: ${error.message}`);
    }
}

/**
 * Get bundle cache directory
 */
function getBundleCacheDir() {
    return path.join(os.tmpdir(), 'circuitpy-bundle-cache');
}

/**
 * Download file from URL
 */
async function downloadFile(url, destPath) {
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': 'CircuitPython-VSCode' }
        });
        
        if (!response.ok) {
            throw new Error(`Download failed: ${response.status} ${response.statusText}`);
        }
        
        if (!response.body) {
            throw new Error('Response body is null');
        }
        
        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        
        // Write buffer to file
        fs.writeFileSync(destPath, buffer);
        
    } catch (error) {
        if (fs.existsSync(destPath)) {
            fs.unlinkSync(destPath);
        }
        throw error;
    }
}

/**
 * Get or download CircuitPython bundle
 */
async function getBundle(cpVersion) {
    const cacheDir = getBundleCacheDir();
    if (!fs.existsSync(cacheDir)) {
        fs.mkdirSync(cacheDir, { recursive: true });
    }
    
    // Get major version for bundle
    const cpMajor = parseInt(cpVersion.split('.')[0]);
    const bundleDir = path.join(cacheDir, `bundle-${cpMajor}.x`);
    const bundleInfoFile = path.join(bundleDir, 'bundle.json');
    
    // Check if bundle exists and is recent (less than 1 week old)
    if (fs.existsSync(bundleInfoFile)) {
        const info = JSON.parse(fs.readFileSync(bundleInfoFile, 'utf8'));
        const age = Date.now() - info.downloadDate;
        const oneWeek = 7 * 24 * 60 * 60 * 1000;
        
        if (age < oneWeek) {
            return bundleDir;
        }
    }
    
    // Download matching bundle
    await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: vscode.l10n.t('Downloading CircuitPython {0}.x bundle...', cpMajor),
        cancellable: false
    }, async (progress) => {
        try {
            // Get latest release info
            const releasesUrl = `https://api.github.com/repos/adafruit/Adafruit_CircuitPython_Bundle/releases/latest`;
            const releaseData = await fetchJson(releasesUrl);
            
            // Find bundle for this CP version
            const bundleName = `adafruit-circuitpython-bundle-${cpMajor}.x-mpy-`;
            const asset = releaseData.assets.find(a => 
                a.name.startsWith(bundleName) && a.name.endsWith('.zip')
            );
            
            if (!asset) {
                throw new Error(
                    vscode.l10n.t('No bundle found for CircuitPython {0}.x.\nPlease update to CircuitPython 9.x or newer for library management support.', cpMajor)
                );
            }
            
            progress.report({ message: vscode.l10n.t('Downloading bundle...') });
            
            // Download ZIP
            const zipPath = path.join(cacheDir, asset.name);
            await downloadFile(asset.browser_download_url, zipPath);
            
            progress.report({ message: vscode.l10n.t('Extracting bundle...') });
            
            // Extract ZIP
            await extractZip(zipPath, bundleDir);
            
            // Find the lib folder (it's in a subdirectory)
            const entries = fs.readdirSync(bundleDir);
            const bundleSubdir = entries.find(e => e.startsWith('adafruit-circuitpython-bundle'));
            if (bundleSubdir) {
                const libPath = path.join(bundleDir, bundleSubdir, 'lib');
                if (fs.existsSync(libPath)) {
                    // Move lib folder to bundle root
                    const newLibPath = path.join(bundleDir, 'lib');
                    if (fs.existsSync(newLibPath)) {
                        fs.rmSync(newLibPath, { recursive: true, force: true });
                    }
                    fs.renameSync(libPath, newLibPath);
                }
                // Clean up subdirectory
                fs.rmSync(path.join(bundleDir, bundleSubdir), { recursive: true, force: true });
            }
            
            // Save bundle info
            fs.writeFileSync(bundleInfoFile, JSON.stringify({
                bundleVersion: cpMajor + '.x',
                downloadDate: Date.now()
            }));
            
            // Clean up ZIP
            fs.unlinkSync(zipPath);
            
        } catch (error) {
            throw error;
        }
    });
    
    return bundleDir;
}

/**
 * Fetch JSON from URL
 */
async function fetchJson(url) {
    return new Promise((resolve, reject) => {
        const requestOptions = { 
            headers: { 'User-Agent': 'CircuitPython-VSCode' } 
        };
        
        https.get(url, requestOptions, (res) => {
            let data = '';
            res.on('data', chunk => {
                data += chunk;
            });
            
            res.on('end', () => {
                try {
                    const jsonData = JSON.parse(data);
                    resolve(jsonData);
                } catch (e) {
                    reject(e);
                }
            });
        }).on('error', (err) => {
            reject(err);
        });
    });
}

/**
 * Parse imports from Python code
 */
function parseImports(code) {
    const imports = new Set();
    const lines = code.split('\n');
    
    for (const line of lines) {
        // Skip comments
        if (line.trim().startsWith('#')) continue;
        
        // Match imports
        const importMatch = line.match(/^\s*import\s+([\w,\s]+)/);
        const fromMatch = line.match(/^\s*from\s+(\w+)/);
        
        if (importMatch) {
            // Split by comma for multiple imports
            importMatch[1].split(',').forEach(module => {
                imports.add(module.trim().split('.')[0]);
            });
        } else if (fromMatch) {
            imports.add(fromMatch[1]);
        }
    }
    
    return Array.from(imports);
}

/**
 * Get library files including dependencies
 */
function getLibraryFiles(libName, bundleLibPath) {
    const files = new Set();
    const processed = new Set();
    
    function addLibrary(name) {
        if (processed.has(name)) return;
        processed.add(name);
        
        // Check for .mpy file
        const mpyFile = `${name}.mpy`;
        const mpyPath = path.join(bundleLibPath, mpyFile);
        if (fs.existsSync(mpyPath)) {
            files.add(mpyFile);
        }
        
        // Check for directory (package)
        const dirPath = path.join(bundleLibPath, name);
        if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
            files.add(name);
        }
        
        // Add dependencies
        if (LIBRARY_DEPENDENCIES[name]) {
            for (const dep of LIBRARY_DEPENDENCIES[name]) {
                addLibrary(dep);
            }
        }
    }
    
    addLibrary(libName);
    return Array.from(files);
}

/**
 * Install a library with its dependencies
 */
function installLibrary(libName, bundleLibPath, deviceLibPath) {
    const files = getLibraryFiles(libName, bundleLibPath);
    
    if (files.length === 0) {
        return false; // Library not found
    }
    
    for (const file of files) {
        const sourcePath = path.join(bundleLibPath, file);
        const destPath = path.join(deviceLibPath, file);
        
        if (fs.statSync(sourcePath).isDirectory()) {
            copyDirectory(sourcePath, destPath);
        } else {
            fs.copyFileSync(sourcePath, destPath);
        }
    }
    
    return true; // Successfully installed
}

/**
 * Fix libraries - auto-install required libraries
 */
async function fixLibraries() {
    try {
        // Get device path
        const config = vscode.workspace.getConfiguration('circuitpython-uploader');
        const devicePath = config.get('devicePath');
        
        if (!devicePath || !fs.existsSync(devicePath)) {
            vscode.window.showErrorMessage(vscode.l10n.t('Please set device path first'));
            return;
        }
        
        // Get device info
        const info = readBootOut(devicePath);
        if (!info) {
            vscode.window.showErrorMessage(vscode.l10n.t('Cannot determine CircuitPython version'));
            return;
        }
        
        // Read code.py
        const codePath = path.join(devicePath, 'code.py');
        if (!fs.existsSync(codePath)) {
            vscode.window.showWarningMessage(vscode.l10n.t('No code.py found on device'));
            return;
        }
        
        const code = fs.readFileSync(codePath, 'utf8');
        const librariesAll = parseImports(code);
        // Filter out built-in modules that must not be installed from the bundle
        const libraries = librariesAll.filter(lib => !INTERNAL_MODULES.has(lib));
        
        if (libraries.length === 0) {
            vscode.window.showInformationMessage(vscode.l10n.t('No imports found in code.py'));
            return;
        }
        
        // Get bundle
        const bundleDir = await getBundle(info.version);
        const bundleLibPath = path.join(bundleDir, 'lib');
        
        // Create lib folder on device if needed
        const deviceLibPath = path.join(devicePath, 'lib');
        if (!fs.existsSync(deviceLibPath)) {
            fs.mkdirSync(deviceLibPath);
        }
        
        // Install libraries
        let installed = [];
        let notFound = [];
        
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: vscode.l10n.t('Installing libraries...'),
            cancellable: false
        }, async (progress) => {
            for (const lib of libraries) {
                progress.report({ message: vscode.l10n.t('Installing {0}...', lib) });
                
                if (installLibrary(lib, bundleLibPath, deviceLibPath)) {
                    installed.push(lib);
                } else {
                    notFound.push(lib);
                }
            }
        });
        
        // Show results
        if (installed.length === 0 && notFound.length === 0) {
            vscode.window.showInformationMessage(vscode.l10n.t('All libraries already installed'));
        } else {
            let message = [];
            if (installed.length > 0) {
                message.push('✅ ' + vscode.l10n.t('Installed: {0}', installed.join(', ')));
            }
            if (notFound.length > 0) {
                message.push('⚠️ ' + vscode.l10n.t('Not in bundle: {0}', notFound.join(', ')));
            }
            vscode.window.showInformationMessage(message.join('\n'));
        }
        
    } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t('Failed: {0}', error.message));
    }
}

/**
 * Upload single library
 */
async function uploadSingleLibrary() {
    try {
        // Get device path
        const config = vscode.workspace.getConfiguration('circuitpython-uploader');
        let devicePath = config.get('devicePath');
        
        if (!devicePath || !fs.existsSync(devicePath)) {
            vscode.window.showErrorMessage(vscode.l10n.t('Please set device path first'));
            return;
        }
        
        // Get device info
        const info = readBootOut(devicePath);
        if (!info) {
            vscode.window.showErrorMessage(vscode.l10n.t('Cannot determine CircuitPython version'));
            return;
        }
        
        // Ask for library name
        const libName = await vscode.window.showInputBox({
            prompt: vscode.l10n.t('Enter library name'),
            placeHolder: vscode.l10n.t('e.g., adafruit_requests, adafruit_display_text'),
            validateInput: (value) => {
                if (!value) return vscode.l10n.t('Library name required');
                return null;
            }
        });
        
        if (!libName) return;
        
        // Get bundle
        let bundleDir;
        try {
            bundleDir = await getBundle(info.version);
        } catch (error) {
            vscode.window.showErrorMessage(
                vscode.l10n.t('Failed to download bundle: {0}. Check your internet connection or try clearing the cache.', error.message)
            );
            return;
        }
        
        const bundleLibPath = path.join(bundleDir, 'lib');
        
        if (!fs.existsSync(bundleLibPath)) {
            vscode.window.showErrorMessage(vscode.l10n.t('Bundle lib folder not found'));
            return;
        }
        
        // Get library files with dependencies
        const files = getLibraryFiles(libName, bundleLibPath);
        
        if (files.length === 0) {
            vscode.window.showErrorMessage(vscode.l10n.t('Library "{0}" not found in bundle', libName));
            return;
        }
        
        // Create lib folder on device if needed
        const deviceLibPath = path.join(devicePath, 'lib');
        if (!fs.existsSync(deviceLibPath)) {
            fs.mkdirSync(deviceLibPath);
        }
        
        // Install library and dependencies
        for (const file of files) {
            const sourcePath = path.join(bundleLibPath, file);
            const destPath = path.join(deviceLibPath, file);
            
            if (fs.statSync(sourcePath).isDirectory()) {
                // Copy directory
                copyDirectory(sourcePath, destPath);
            } else {
                // Copy file
                fs.copyFileSync(sourcePath, destPath);
            }
        }
        
        vscode.window.showInformationMessage(
            files.length > 1
                ? vscode.l10n.t('Installed {0} with {1} dependencies', libName, files.length - 1)
                : vscode.l10n.t('Installed {0}', libName)
        );
        
    } catch (error) {
        vscode.window.showErrorMessage(vscode.l10n.t('Failed to upload library: {0}', error.message));
    }
}

/**
 * Copy directory recursively
 */
function copyDirectory(source, dest) {
    if (!fs.existsSync(dest)) {
        fs.mkdirSync(dest);
    }
    
    const files = fs.readdirSync(source);
    
    for (const file of files) {
        const sourcePath = path.join(source, file);
        const destPath = path.join(dest, file);
        
        if (fs.statSync(sourcePath).isDirectory()) {
            copyDirectory(sourcePath, destPath);
        } else {
            fs.copyFileSync(sourcePath, destPath);
        }
    }
}

function deactivate() {
    if (consoleHandle) consoleHandle.dispose();
    consoleHandle = null;
    if (statusBar) statusBar.dispose();
    statusBar = null;
    const b = board;
    board = null;
    return b ? b.disconnect() : undefined;
}

module.exports = {
    activate,
    deactivate
}