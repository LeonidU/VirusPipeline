# scripts/deployment/rollback.sh
#!/bin/bash
# rollback.sh - Rollback deployment script

set -e

NAMESPACE="pipeline-system"
HELM_RELEASE="pipeline-system"
REVISION=${1}

if [ -z "$REVISION" ]; then
  echo "Usage: ./rollback.sh <revision>"
  echo "To list revisions: helm history ${HELM_RELEASE} -n ${NAMESPACE}"
  exit 1
fi

echo "🔄 Rolling back to revision ${REVISION}..."

helm rollback ${HELM_RELEASE} ${REVISION} -n ${NAMESPACE} --wait

echo "✅ Rollback complete!"

# Check status
kubectl rollout status deployment/backend -n ${NAMESPACE}
kubectl rollout status deployment/celery-worker -n ${NAMESPACE}
