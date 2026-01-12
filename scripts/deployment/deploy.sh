#!/bin/bash
# deploy.sh - Production deployment script

set -e

# Configuration
ENVIRONMENT=${1:-production}
NAMESPACE="pipeline-system"
HELM_RELEASE="pipeline-system"

echo "🚀 Deploying Pipeline System to ${ENVIRONMENT}"

# Check prerequisites
command -v kubectl >/dev/null 2>&1 || { echo "kubectl is required but not installed."; exit 1; }
command -v helm >/dev/null 2>&1 || { echo "helm is required but not installed."; exit 1; }

# Create namespace if it doesn't exist
kubectl create namespace ${NAMESPACE} --dry-run=client -o yaml | kubectl apply -f -

# Apply secrets (should be stored securely, not in git)
echo "📝 Applying secrets..."
kubectl apply -f deployment/kubernetes/secrets/ -n ${NAMESPACE}

# Apply ConfigMaps
echo "📝 Applying ConfigMaps..."
kubectl apply -f deployment/kubernetes/configmaps/ -n ${NAMESPACE}

# Deploy with Helm
echo "📦 Deploying with Helm..."
helm upgrade --install ${HELM_RELEASE} ./deployment/helm/pipeline-system \
  --namespace ${NAMESPACE} \
  --values deployment/helm/pipeline-system/values.${ENVIRONMENT}.yaml \
  --wait \
  --timeout 10m

# Run database migrations
echo "🗄️ Running database migrations..."
kubectl exec -n ${NAMESPACE} deployment/backend -- alembic upgrade head

# Check deployment status
echo "✅ Checking deployment status..."
kubectl rollout status deployment/backend -n ${NAMESPACE}
kubectl rollout status deployment/celery-worker -n ${NAMESPACE}

# Get ingress URL
INGRESS_URL=$(kubectl get ingress -n ${NAMESPACE} pipeline-ingress -o jsonpath='{.spec.rules[0].host}')
echo "🌐 Application deployed to: https://${INGRESS_URL}"

# Health check
echo "🏥 Running health check..."
sleep 10
curl -f https://${INGRESS_URL}/api/v1/monitoring/health || echo "Health check failed"

echo "✅ Deployment complete!"
