# Changelog

## 1.1.0

- Serial console: command "Open Serial Console", port selection ("Select Serial Port", setting `circuitpython-uploader.serialPort`), status bar item.
- With several boards connected, the console finds the port of the drive by the board UID.
- ESP32 USB-Serial/JTAG and USB-serial bridges are opened with DTR and RTS released, so the console does not leave the board in the bootloader.
- Clickable traceback lines open the file and line.
- Automatic reconnect after the board resets.
- Console opens after upload; turn off with `circuitpython-uploader.openConsoleOnUpload`.
- Clear messages for a busy port and for Linux `dialout` permissions.
- Files written to the drive are fsynced.
- Czech UI.
- Per-platform packages on the Marketplace and Open VSX, one universal `.vsix` on GitHub Releases.
- Requires VS Code 1.90 or newer. No Python needed.

## 1.0.2

- Library fixer ignores internal CircuitPython modules.

## 1.0.1

- "Upload as filename" command.
- Backups only when overwriting an existing file.

## 1.0.0

- Initial release.
