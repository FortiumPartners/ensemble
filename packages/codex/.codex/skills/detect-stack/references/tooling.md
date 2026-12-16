# detect-stack: Tooling

Detail for the `detect-stack` tooling section; the summary and when to read this file are in [SKILL.md](../SKILL.md).

Use it to auto-load tooling skills (`helm`, `kubernetes`, `flyio`), to analyze the tooling stack of an existing project, or for dynamic skill loading in CI/CD.

```bash
node .codex/skills/detect-stack/detect-stack.js /path/to/project --axis=tooling                       # every tool
node .codex/skills/detect-stack/detect-stack.js /path/to/project --axis=tooling --tools=helm          # one tool
node .codex/skills/detect-stack/detect-stack.js /path/to/project --axis=tooling --min-confidence=0.8  # stricter
```

## Detection signals

Signals are scored by weight. The content signals (`api_version`, `kind_field`, `application_yaml`, `cli`, `fly_cli`, `fly_domain`) match regular expressions against file contents.

| Tool | Signal | Weight | Evidence |
|------|--------|--------|----------|
| Helm | `chart_yaml` | 0.6 | `Chart.yaml` |
| | `values_yaml` | 0.3 | `values.yaml` |
| | `templates_dir` | 0.2 | `templates/` directory |
| | `cli` | 0.2 | root `*.sh` containing `helm install`, `upgrade`, `rollback`, `template`, `lint`, `package`, `dependency` |
| | `config` | 0.1 | `.helmignore`, `requirements.yaml`, `Chart.lock` |
| Kubernetes | `api_version` | 0.5 | root `*.yaml` with `apiVersion: v1`, `apps/v1`, `batch/v1`, `networking.k8s.io/v1`, `policy/v1` or `rbac.authorization.k8s.io/v1` |
| | `kind_field` | 0.4 | root `*.yaml` with `kind:` Deployment, Service, Pod, StatefulSet, DaemonSet, Job, CronJob, Ingress, ConfigMap, Secret, PersistentVolume, PersistentVolumeClaim, ServiceAccount, Role, RoleBinding, ClusterRole, ClusterRoleBinding, NetworkPolicy |
| | `kustomization` | 0.3 | `kustomization.yaml` or `.yml` |
| | `cli` | 0.2 | root `*.sh` containing `kubectl apply`, `get`, `describe`, `delete`, `create`, `exec`, `logs`, `port-forward` |
| | `config` | 0.2 | `.kube/config`, `kubeconfig`, or a `k8s/` entry |
| | `manifests_dir` | 0.1 | `k8s/`, `kubernetes/` or `manifests/` directory |
| Kustomize | `kustomization_yaml` | 0.7 | `kustomization.yaml` or `.yml` |
| | `cli` | 0.3 | root `*.sh` containing `kustomize build`, `kubectl apply -k`, `kubectl kustomize` |
| ArgoCD | `application_yaml` | 0.6 | root `*.yaml` with `kind: Application` or `apiVersion: argoproj.io/v1alpha1` |
| | `cli` | 0.3 | root `*.sh` containing `argocd app`, `argocd sync`, `argocd login` |
| | `config` | 0.2 | `argocd/` directory |
| Fly.io | `fly_toml` | 0.7 | `fly.toml`, found within 3 path levels (`fly.toml`, `a/fly.toml`, `a/b/fly.toml`) |
| | `fly_cli` | 0.15 | root `*.sh`, `*.yml`, `*.yaml` containing `fly deploy`, `launch`, `scale`, `secrets`, `regions`, `status`, `logs`, `ssh`, `machine`, `redis`, or `flyctl deploy`, `launch` |
| | `fly_domain` | 0.1 | `*.toml`, `*.yaml`, `*.yml`, `*.json`, `.env*`, `config.env` (within 5 path levels) containing `.fly.dev`, `.fly.io`, `fly_app_name`, `FLY_APP_NAME`, `FLY_API_TOKEN`, `FLY_REGION` |
| | `dockerfile_flyio` | 0.05 | a root `Dockerfile` (existence only) |

Root-level means the project directory itself, not its subdirectories. A manifest in `k8s/deployment.yaml` does not trigger `api_version` or `kind_field` (only the `k8s/` directory signals fire), and a script in `scripts/deploy.sh` does not trigger a `cli` signal. `fly_domain` is the one content signal that searches subdirectories.

## Confidence

```text
confidence = sum of detected signal weights / sum of all the tool's signal weights
             + 0.1 when at least 3 signals are detected, capped at 1.0
```

A tool is reported at confidence 0.7 or more (`--min-confidence` changes this). Examples: a Helm chart with `Chart.yaml`, `values.yaml` and `templates/` scores (0.6 + 0.3 + 0.2) / 1.4 + 0.1 = 0.89; adding a `helm upgrade` script gives (0.6 + 0.3 + 0.2 + 0.2) / 1.4 = 0.93, plus the boost, capped at 1.0. `Chart.yaml` and `values.yaml` alone (0.64, no boost) are not enough. A lone `fly.toml` scores exactly 0.7 and is detected.

Tooling entries add `description` and `high_confidence` (a signal of weight 0.7 or more fired, which only `kustomization_yaml` and `fly_toml` can do).

## Using the result

```bash
TOOLING=$(node .codex/skills/detect-stack/detect-stack.js --axis=tooling /path/to/project)

if echo "$TOOLING" | jq -e '.results[] | select(.name=="helm")' > /dev/null; then
  cat skills/helm/SKILL.md
fi
if echo "$TOOLING" | jq -e '.results[] | select(.name=="kubernetes")' > /dev/null; then
  cat skills/kubernetes/SKILL.md
fi
```

```javascript
const { detect } = require('./.codex/skills/detect-stack/detect-stack');

const result = await detect('tooling', projectPath);
for (const tool of result.results) {
  console.log(`${tool.display_name}: ${(tool.confidence * 100).toFixed(0)}%`, tool.signals);
}
```

## Example projects

Helm chart:

```text
my-chart/
  Chart.yaml           chart_yaml
  values.yaml          values_yaml
  templates/           templates_dir
    deployment.yaml
  .helmignore          config
```

Result: `helm` at 0.96 with four signals (`chart_yaml`, `values_yaml`, `templates_dir`, `config`).

Kubernetes manifests with Kustomize (manifests in the project root, because the content signals do not look into subdirectories):

```text
my-app/
  deployment.yaml      api_version, kind_field
  service.yaml
  ingress.yaml
  kustomization.yaml   kustomization (Kubernetes) and kustomization_yaml (Kustomize)
```

Result: `kubernetes` at 0.81 (`api_version`, `kind_field`, `kustomization`) and `kustomize` at 0.70 (`kustomization_yaml`).

Helm chart that is deployed with `kubectl apply -k`, with a `deploy.sh` containing `helm upgrade --install` and `kubectl apply -k`:

```text
my-app/
  Chart.yaml, values.yaml, templates/
  service.yaml, kustomization.yaml
  deploy.sh
```

Result: `helm` 1.00, `kustomize` 1.00 and `kubernetes` 0.92, all three in `results`; load the `helm` and `kubernetes` skills.

## Troubleshooting

- Nothing detected: inspect `all_results` for the closest candidate and its signals, or lower `--min-confidence`.
- False positives: raise `--min-confidence` (for example 0.8).
- Slow scans: keep dependency and build output out of the project tree; `node_modules`, `.git` and `vendor` are already skipped.
