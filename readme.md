# CircuitPython Uploader

VS Code extension for uploading code and managing libraries on CircuitPython devices.

> **This extension was created as a tool for [MakerClass](https://makerclass.cz) courses** 🎓  
> Follow me on [X (Twitter)](https://x.com/MakerClassCZ) for the latest tips and tricks in programming and electronics!  
> *Note: The resources are primarily in Czech language*

## Features

- 🚀 **Quick Upload** - Upload current Python file as `code.py` (Ctrl+Alt+U)
- 📁 **Upload as Filename** - Upload file keeping its original name
- 🔍 **Auto-detection** - Automatically find connected CircuitPython devices
- 📊 **Device Info** - Shows CircuitPython version and board type with copyable output
- 📚 **Library Management** - Auto-install libraries from official bundle
- 💾 **Backups** - Automatic backup of existing code.py before overwriting
- 🖥️ **Serial Console** - Built-in console for the board's output and REPL (no Python, pyserial or other tools needed)
  - Clickable traceback lines open the file and line in the editor
  - Reconnects automatically after the board resets
  - Opens after each upload (setting `circuitpython-uploader.openConsoleOnUpload`)
  - Status bar item shows the selected port; clear messages for a busy port and for missing permissions on Linux
- 🇨🇿 **Czech UI** - The interface follows the VS Code display language (English or Czech)
- ✅ **Safe writes** - Files are flushed to the drive (fsync) so the board never restarts on a half-written file

<img width="600" height="174" alt="image" src="https://github.com/user-attachments/assets/22bb1771-f0e9-4b1a-80fe-ee9e1c552f7d" />


## Requirements

- VS Code 1.90 or higher
- No Python or other tools to install
- CircuitPython 9.x or 10.x device
- Internet connection for library bundle download (first use)

## Installation

### Marketplace (Recommended)

Install **CircuitPython Uploader** from the Visual Studio Marketplace (Extensions view, Ctrl+Shift+X) or from Open VSX (VSCodium and others).

### VSIX

1. Go to [Releases](https://github.com/MakerClassCZ/circuitpython-uploader/releases)
2. Download the single `.vsix` file (it works on Windows, macOS and Linux)
3. Open VS Code → Extensions (Ctrl+Shift+X)
4. Click "..." → "Install from VSIX..." → Select the file

### Manual (Alternative)

1. Download this repository as ZIP
2. Extract and rename folder to: `makerclass.circuitpython-uploader-{version}` (version e.g. 1.0.2)
3. Copy to VS Code extensions directory:
   - Windows: `%USERPROFILE%\.vscode\extensions\`
   - macOS/Linux: `~/.vscode/extensions/`
4. Restart VS Code

## Usage

### Upload Code

**Upload as code.py** (default behavior):
1. Open a Python file
2. Press `Ctrl+Alt+U` (Windows/Linux) or `Cmd+Alt+U` (Mac)
3. File uploads as `code.py` to the device

**Upload with original filename**:
1. Open a Python file
2. Use command: `CircuitPython: Upload as filename`
3. File keeps its original name (e.g., `main.py`, `sensor_test.py`)

### Manage Libraries

**Fix Libraries** - Automatically install all libraries imported in code.py:
- Command: `CircuitPython: Fix Libraries`

**Upload Library** - Install a specific library:
- Command: `CircuitPython: Upload Library`
- Enter library name when prompted

Libraries are downloaded from the official Adafruit bundle and cached for 1 week.

### Serial Console

- `CircuitPython: Open Serial Console` - open the console for the board's serial port (also opens after an upload)
- `CircuitPython: Select Serial Port` - choose the port when several boards are connected; the choice is remembered per workspace

Click a traceback line (`File "code.py", line 12`) to jump to it. After a reset the console reconnects by itself.

**Linux:** add yourself to the `dialout` group to open the port, then log out and in again:
`sudo usermod -aG dialout $USER` (on Arch and some others the group is `uucp`).

### Other Commands

- `CircuitPython: Upload as code.py` - Upload file as code.py (default)
- `CircuitPython: Upload as filename` - Upload file keeping original name
- `CircuitPython: Auto-detect Device` - Find and set device path
- `CircuitPython: Set Device Path` - Manually set device path
- `CircuitPython: Show Device Info` - Display device information (version, board, path)
- `CircuitPython: Open Serial Console` / `CircuitPython: Select Serial Port` - see above

## Configuration

VS Code settings:
- `circuitpython-uploader.devicePath` - Path to CircuitPython device
- `circuitpython-uploader.createBackup` - Create backup before upload (default: true)
- `circuitpython-uploader.serialPort` - Serial port of the board (empty = detect automatically)
- `circuitpython-uploader.openConsoleOnUpload` - Open the serial console after an upload (default: true)

## Version History

### v1.1.0
- ✨ Serial console with clickable tracebacks, automatic reconnect after reset, port selection and status bar item
- ✨ Opens the console after upload (`openConsoleOnUpload`)
- 🔧 Clear messages for a busy port and for Linux `dialout` permissions
- 🔧 Files are fsynced when written to the drive
- 🌍 Czech UI
- 📦 Per-platform packages (Windows, macOS, Linux x64/ARM) on the Marketplace and Open VSX; one universal `.vsix` on GitHub Releases
- ⚠️ Requires VS Code 1.90 or newer; no Python needed

### v1.0.2
- ✅ Library fixer now ignores internal/built-in CircuitPython modules ("internal modules").

### v1.0.1
- ✨ Added "Upload as filename" command to preserve original file names
- 🔧 Improved backup logic - backups only created when overwriting existing files
- 🧹 Refactored code to eliminate duplication between upload functions

### v1.0.0
- Initial release with basic upload and library management features

## Troubleshooting

- **Bundle not found**: Update to CircuitPython 9.x or newer
- **Library not in bundle**: Check if it's a built-in module or needs manual installation  
- **Port is busy**: another program (Thonny, Mu, `screen`, another VS Code window) holds the serial port. Close it and open the console again.
- **Permission denied on Linux**: add yourself to the `dialout` group (see Serial Console above).
- **Serial console unavailable / native module message**: the serial module for your platform could not be loaded. Uploading still works. Install the platform-specific package from the Marketplace or Open VSX, or the universal `.vsix` from Releases; on Windows ARM64 and 32-bit ARM Linux support is best effort.
- **Clear cache**: Delete `/tmp/circuitpy-bundle-cache` (contains all bundle versions)


## License

MIT


## Release checklist (hardware)

Run by the maintainer before tagging a release. Test on Windows, macOS and Linux:

- [ ] Raspberry Pi Pico: drive upload and console
- [ ] Raspberry Pi Pico W: drive upload and console
- [ ] ESP32-S3, native USB: drive upload and console
- [ ] ESP32-C3, USB-Serial/JTAG: console
- [ ] ESP32-C3 with a CH340 or CP2102 bridge: opening the console must NOT reset the board into the bootloader. After Ctrl-D the console shows the normal banner.
- [ ] Reconnect after a reset (unplug/replug or Ctrl-D) without reopening the console
- [ ] Busy port: open the same port in Thonny and check the busy-port message
