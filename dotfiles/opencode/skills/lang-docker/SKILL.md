---
name: lang-docker
description: Conventions Dockerfile et Docker Compose de l'utilisateur. À charger avant d'écrire, modifier ou relire un Dockerfile, compose.yaml ou docker-compose.yml.
---

# Docker / Docker Compose

- Indentation : 2 espaces
- Clé `environment` (pas `environnement`)
- Secrets dans `.secrets/`, injectés via Docker secrets — jamais en variable d'env directe
- Chemins de volumes vérifiés contre la structure réelle du repo
