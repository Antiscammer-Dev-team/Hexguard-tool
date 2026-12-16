# Security Policy

## Reporting a vulnerability

Please report suspected vulnerabilities privately by email to **hexguard.bot@gmail.com**. Include:
- A concise description and the affected component or version.
- Reproduction steps and impact, using only systems and Discord servers you own or are explicitly authorized to test.
- Any relevant logs with tokens, session cookies, personal data, and server identifiers removed.

Please do not publish an unpatched vulnerability or include secrets in a public issue. We will acknowledge reports and coordinate a fix and disclosure timeline.

## Scope and testing boundaries

Hexguard is a Discord bot and web dashboard. Testing must respect Discord's API, Developer Policy, and Terms of Service, as well as the hosting providers' terms.

The following are out of scope and must not be performed:
- Reading or attempting to access users' DMs or private message content.
- Self-bots, user-token automation, or actions outside the supported bot API.
- Cross-server tracking, correlation, or data collection without explicit opt-in from each participating server.
- Testing against servers, accounts, infrastructure, or third-party services without authorization.
- Destructive actions, denial of service, spam, social engineering, or accessing/modifying data that is not yours.

## Safe handling

Use test servers and test accounts. Avoid collecting message content. Redact credentials and personal data from reports. Do not run destructive tests in production. Any proposed remediation should be non-destructive by default and reversible where the platform supports it.

This policy does not grant permission to access systems or data. All testing remains subject to applicable law and the relevant platform terms.
