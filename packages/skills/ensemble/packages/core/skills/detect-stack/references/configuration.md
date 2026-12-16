# detect-stack: Configuration

Detail for the `detect-stack` configuration section; the summary and when to read this file are in [SKILL.md](../SKILL.md).

| File | Contents |
|------|----------|
| `patterns/framework.json` | Frameworks with package, file and import patterns, boost factors, `detectionConfig` (threshold 0.8, at most 3 candidates) |
| `patterns/test.json` | Runners with config files, package indicators, test directories and patterns, and the four confidence weights |
| `patterns/tooling.json` | Tools with weighted signals, `confidence_boost`, `detection_rules` (threshold 0.7, boost from 3 signals) |
| `patterns/cloud.json` | Providers with weighted signals, `confidence_boost`, `detection_rules` |

To add a framework, runner, tool or provider, add an entry to the matching file. The key becomes the detector name, so use the name of the skill it should load (lowercase kebab-case). The tests in `__tests__/detect-stack.test.js` check that every detector name is an existing skill name; a name without a skill must be listed there as an exception.

Adjusting weights, thresholds or boosts changes scoring for every consumer; `__tests__/axes.test.js` and `__tests__/cloud.test.js` pin the current values and will fail until updated deliberately.

Example: adding a cloud provider. Only the six signal kinds above (`terraform`, `npm`, `python`, `cli`, `docker`, `config`) are evaluated, and a provider's confidence is measured against the signals it defines, so a provider that defines only `terraform` reaches 1.0 on one match:

```json
{
  "providers": {
    "digitalocean": {
      "name": "DigitalOcean",
      "confidence_boost": 0.3,
      "detection_signals": {
        "terraform": {
          "weight": 0.5,
          "patterns": ["provider \"digitalocean\"", "digitalocean_droplet"]
        }
      }
    }
  }
}
```

Example: adjusting detection rules. `tooling.json` and `cloud.json` read two values from `detection_rules`, `minimum_confidence` (lower is more permissive) and `minimum_signals_for_boost` (lower applies the boost earlier); the boost itself is each entry's `confidence_boost`:

```json
{
  "detection_rules": {
    "minimum_confidence": 0.6,
    "minimum_signals_for_boost": 2
  }
}
```
