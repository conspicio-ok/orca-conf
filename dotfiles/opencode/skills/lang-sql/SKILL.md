---
name: lang-sql
description: Conventions SQL et MariaDB de l'utilisateur. À charger avant d'écrire, modifier ou relire un fichier .sql ou un schéma de base de données.
---

# SQL / MariaDB

- ENGINE InnoDB explicite sur toutes les tables avec FK
- Types cohérents entre clé primaire et clé étrangère (INT ↔ INT, pas VARCHAR ↔ INT)
- Clé primaire simple : déclarée inline (`id INT AUTO_INCREMENT PRIMARY KEY`), pas en clause séparée — sauf clé composite (plusieurs colonnes) où `PRIMARY KEY (a, b)` en fin de table est obligatoire
- Clé étrangère simple : déclarée inline (`REFERENCES table(col)`) — sauf si `ON DELETE`/`ON UPDATE` est nécessaire, auquel case `CONSTRAINT` séparé
- Pas de `NOT NULL` sur une colonne `PRIMARY KEY` — redondant, le standard l'implique
