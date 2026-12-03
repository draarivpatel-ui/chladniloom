# Security policy

## Reporting a vulnerability

Use the private GitHub Security Advisory form at [Report a vulnerability](https://github.com/draarivpatel-ui/chladniloom/security/advisories/new). Do not open a public issue, pull request or discussion with exploit details.

Never include a live secret, token, cookie, private key, victim hostname or proprietary payload in a report. Use synthetic values and redacted transcripts.

## Supported versions

| Version | Status |
| --- | --- |
| latest `main` | Supported |

Security fixes are applied to the latest state of the default branch.

## Scope

This policy covers the static ChladniLoom acoustic-sculpture studio, including physics simulation, companion modes, SVG and STL export, provenance stamps, local browser state and WebAudio resonator controls.

In scope:

- A cross-site scripting or HTML injection path through plate state, harmonic-mode data, export metadata, share state or browser rendering.
- A serialization or restoration flaw that bypasses validation, corrupts another scene or executes attacker-controlled code.
- An SVG, STL, JSON, CSV or Markdown export flaw that writes attacker-controlled active content or spreadsheet formulas into generated output.
- A local persistence or browser-state flaw that loads attacker-controlled application data across sessions without validation.
- A microphone, speaker or WebAudio boundary flaw that misrepresents real audio capture or sends data off the device.

Out of scope:

- Browser vulnerabilities, operating system compromise or physical access to the machine.
- Damage caused by fabricated physical artifacts, laser cutters, pen plotters or 3D printers, or by modified copies of the static application.
- The documented accuracy limits of approximate plate and material models, unless a report shows a specific validation or output integrity failure.

## Coordinated disclosure

- Acknowledgment: within 3 business days.
- Initial triage: within 14 calendar days.
- Fix or mitigation target: within 90 calendar days for confirmed reports.
- Coordinated public disclosure: up to 90 days by default, adjusted by mutual agreement when exploitation or user risk requires a different date.
