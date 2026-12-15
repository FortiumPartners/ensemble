# detect-stack: Cloud providers

Detail for the `detect-stack` cloud providers section; the summary and when to read this file are in [SKILL.md](../SKILL.md).

```bash
node .codex/skills/detect-stack/detect-stack.js --axis=cloud                          # current directory
node .codex/skills/detect-stack/detect-stack.js /path/to/project --axis=cloud
node .codex/skills/detect-stack/detect-stack.js /path/to/project --axis=cloud --provider=aws        # manual override
node .codex/skills/detect-stack/detect-stack.js /path/to/project --axis=cloud --min-confidence=0.8
```

```javascript
const { detect } = require('./.codex/skills/detect-stack/detect-stack');

const result = await detect('cloud', '/path/to/project');
if (result.detected) {
  console.log(`Detected: ${result.results[0].display_name}`);
  console.log(`Confidence: ${(result.confidence * 100).toFixed(1)}%`);
  console.log(`Signals: ${result.results[0].signal_count}`);
}
const forced = await detect('cloud', '/path/to/project', { provider: 'aws' });
```

## Detection signals

| Signal | Weight | Evidence |
|--------|--------|----------|
| `terraform` | 0.5 | Any `*.tf` file declaring the provider or its resources: `provider "aws"`, `aws_vpc`; `provider "google"`, `google_compute_instance`; `provider "azurerm"`, `azurerm_storage_account` |
| `npm` | 0.3 | Root `package.json` containing `@aws-sdk/`, `aws-sdk`, `@aws-cdk/`, `aws-cdk-lib`; `@google-cloud/`, `googleapis`; `@azure/`, `azure-` |
| `python` | 0.3 | Root `requirements.txt` containing `boto3`, `botocore`, `aws-cdk-lib`; `google-cloud-`, `google-api-python-client`; `azure-`, `msrestazure` |
| `config` | 0.3 | Existence of `.aws/config`, `.aws/credentials`, `aws-cli.yml`, `cloudformation.yml`; `.gcloud/`, `gcloud-cli.yml`, `cloudbuild.yaml`, `service-account.json`; `.azure/`, `azure-pipelines.yml`, `azuredeploy.json` |
| `cli` | 0.2 | Any `*.sh` containing `aws configure`, `aws s3`, `aws ec2`, ...; `gcloud` or `gsutil` commands, ...; `az` commands, `azure-cli`, `az vm`, ... |
| `docker` | 0.2 | Any `Dockerfile*` with base images `FROM public.ecr.aws`, `FROM amazon/`; `FROM gcr.io`, `FROM us.gcr.io`, `FROM eu.gcr.io`; `FROM mcr.microsoft.com`, `FROM azurecr.io` |

Example indicators per provider: AWS `aws_s3_bucket`, `aws_lambda_function`, `@aws-sdk/client-s3`, `boto3`, `aws s3 sync`, `FROM public.ecr.aws/lambda/nodejs`; GCP `google_storage_bucket`, `@google-cloud/storage`, `google-cloud-storage`, `gcloud compute`, `gsutil cp`, `FROM gcr.io/google-appengine/nodejs`; Azure `azurerm_virtual_machine`, `@azure/storage-blob`, `azure-storage-blob`, `az vm create`, `FROM mcr.microsoft.com/azure-functions/node`. Pattern lists are in `patterns/cloud.json`.

## Confidence

```text
confidence = sum of detected signal weights / 1.8 (the sum of all six weights)
             + 0.3 when at least 3 signals are detected, capped at 1.0
```

A provider is detected at confidence 0.7 or more. The boost is each provider's `confidence_boost` (0.3); the `multi_signal_boost` value in `detection_rules` is not used.

Consequences worth knowing: one signal is never enough (Terraform alone scores 0.5 / 1.8 = 0.28, a config file or package 0.17, a script or Dockerfile 0.11), and two signals are never enough either (the boost needs three). Three well-chosen signals are, for example Terraform + `package.json` SDK + a CLI script = (0.5 + 0.3 + 0.2) / 1.8 + 0.3 = 0.86. For a project with a single signal, read `all_results[0]` (the top candidate and its signals) or pass `--min-confidence`.

`results` lists every provider at or above the threshold, so a multi-cloud project reports several; load the skill of each. `primary` is the highest.

## Using the result

```bash
DETECTION=$(node .codex/skills/detect-stack/detect-stack.js --axis=cloud .)
PROVIDER=$(echo "$DETECTION" | jq -r '.primary')

case "$PROVIDER" in
  aws)       cat skills/aws/SKILL.md ;;
  gcp|azure) echo "No dedicated skill for $PROVIDER; use cloud-agnostic patterns" ;;
  null)      echo "No cloud provider detected" ;;
esac

echo "$DETECTION" | jq -r '.results[].name'    # every provider above the threshold
```

An `infrastructure-specialist` style workflow: detect at task start, load the matching skill when the provider is detected with 70% or more confidence, load every provider's skill for multi-cloud projects, and accept a `--cloud-provider` style flag to bypass detection.

## Common issues

- Low confidence (below 0.7): the project may use several providers (compare `all_results`), have few cloud-specific files, or use infrastructure as code other than Terraform.
- False positives: raise `--min-confidence` and check which signals fired. Some patterns are short substrings (the `az` and `gcloud` command prefixes, `azure-`), so unrelated text in scripts or manifests can match.
- No detection: check the project path, that the files are not under `node_modules` or `.git`, and that `patterns/cloud.json` lists the indicators you expect.

## Best practices

1. Run detection early, at task start, so the right skill is loaded before any provider-specific work.
2. Log the confidence and signals, so detection accuracy can be reviewed afterwards.
3. Provide `--provider` for edge cases instead of guessing.
4. Handle multi-cloud projects: load a skill for every provider in `results`.
5. Cache the detection result for the session instead of re-scanning.

## Performance

Typically under 100 ms for a normal project: glob patterns with ignore lists, whole-file reads of the matched files only.
