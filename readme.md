# CircuitPython Uploader

VS Code extension for uploading code and managing libraries on CircuitPython devices.

## Features

- 🚀 **Quick Upload** - Upload current Python file as `code.py` (Ctrl+Alt+U)
- 🔍 **Auto-detection** - Automatically find connected CircuitPython devices
- 📊 **Device Info** - Shows CircuitPython version and board type with copyable output
- 📚 **Library Management** - Auto-install libraries from official bundle
- 💾 **Backups** - Automatic backup of existing code.py before overwriting

<img width="600" height="174" alt="image" src="https://github.com/user-attachments/assets/22bb1771-f0e9-4b1a-80fe-ee9e1c552f7d" />


## Requirements

- VS Code 1.74.0 or higher
- CircuitPython 9.x or 10.x device
- Internet connection for library bundle download (first use)

## Installation

### VSIX (Recommended)

1. Go to [Releases](https://github.com/your-username/circuitpython-uploader/releases)
2. Download the latest `.vsix` file
3. Open VS Code → Extensions (Ctrl+Shift+X)
4. Click "..." → "Install from VSIX..." → Select the file

### Manual (Alternative)

1. Download this repository as ZIP
2. Extract and rename folder to: `makerclass.circuitpython-uploader-1.0.0`
3. Copy to VS Code extensions directory:
   - Windows: `%USERPROFILE%\.vscode\extensions\`
   - macOS/Linux: `~/.vscode/extensions/`
4. Restart VS Code

## Usage

### Upload Code
1. Open a Python file
2. Press `Ctrl+Alt+U` (Windows/Linux) or `Cmd+Alt+U` (Mac)
3. File uploads as `code.py` to the device

### Manage Libraries

**Fix Libraries** - Automatically install all libraries imported in code.py:
- Command: `CircuitPython: Fix Libraries`

**Upload Library** - Install a specific library:
- Command: `CircuitPython: Upload Library`
- Enter library name when prompted

Libraries are downloaded from the official Adafruit bundle and cached for 1 week.

### Other Commands

- `CircuitPython: Auto-detect Device` - Find and set device path
- `CircuitPython: Set Device Path` - Manually set device path
- `CircuitPython: Show Device Info` - Display device information (version, board, path)

## Configuration

VS Code settings:
- `circuitpython-uploader.devicePath` - Path to CircuitPython device
- `circuitpython-uploader.createBackup` - Create backup before upload (default: true)

## Troubleshooting

- **Bundle not found**: Update to CircuitPython 9.x or newer
- **Library not in bundle**: Check if it's a built-in module or needs manual installation  
- **Clear cache**: Delete `/tmp/circuitpy-bundle-cache` (contains all bundle versions)


## License

MIT
