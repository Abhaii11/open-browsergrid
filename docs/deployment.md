# Deployment

## Docker Compose

```bash
docker compose up -d
```

## Kubernetes (Raw Manifests)

Manifests are provided in `deploy/k8s/`:

```bash
kubectl apply -f deploy/k8s/deployment.yaml
kubectl apply -f deploy/k8s/service.yaml
```

Includes `/health` liveness probe, `/ready` readiness probe, `/dev/shm` memory mount (`2Gi`), and Prometheus scrape annotations.

## Helm Chart

```bash
helm install browsergrid ./deploy/helm/open-browsergrid \
  --set config.maxSessions=20 \
  --set persistence.enabled=true \
  --set autoscaling.enabled=true
```

See [values.yaml](../deploy/helm/open-browsergrid/values.yaml) for all chart values (PVC for persistent profiles, HPA autoscaling, proxy rotation, and logging options).

## Prometheus & Grafana

Scrape `GET /metrics` and import [deploy/grafana/dashboard.json](../deploy/grafana/dashboard.json) into Grafana to visualize:

- Active, launching, and queued sessions
- Sessions created/closed counters and p95 session duration
- CDP messages/sec and per-session RSS memory
