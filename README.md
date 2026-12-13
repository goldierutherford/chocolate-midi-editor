# chocolate-midi-editor

Edit the settings of an M-VAVE Chocolate or Chocolate Plus MIDI foot controller in the browser.
Runs in Chrome or Edge: no install.

Open: [yudaikobayashi.github.io/chocolate-midi-editor](https://yudaikobayashi.github.io/chocolate-midi-editor/)

## Use

1. Connect the pedal to the PC with USB.
2. Open the page in Chrome and allow MIDI.
3. Click "Backup" before changing anything.

Not made or supported by M-VAVE. Use at your own risk.

## Run locally

Open `public/index.html` in Chrome, or serve `public/` with any static web server.

## Credits

- SysEx packet format and Chocolate Plus settings layout: [Chocolate Studio](https://github.com/matheus3301/chocolate-studio) (MIT, Copyright (c) 2026 Matheus Monteiro and Chocolate Studio contributors)
- Chocolate settings layout: based on the captures in [mvave-chocolate-sysex](https://github.com/cbix/mvave-chocolate-sysex), checked on the pedal
- Chocolate Plus Advanced Custom layout: [ChocoEdit](https://github.com/jonpikereally/ChocoEdit) (MIT, Copyright (c) 2026 Jon Pike), matching Chocolate Studio
- Chocolate Advanced Custom layout: [fauconnier-n/chocolate-editor](https://github.com/fauconnier-n/chocolate-editor) (docs/PROTOCOL.md)

## License

MIT, Copyright (c) 2026 Yudai Kobayashi. See LICENSE.
