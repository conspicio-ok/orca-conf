---
name: lang-go
description: Conventions de code Go de l'utilisateur. À charger avant d'écrire, modifier ou relire un fichier .go ou un go.mod.
---

# Go

- Types, interfaces : `PascalCase`
- Variables, fonctions : `camelCase` (exportés en `PascalCase`, imposé par Go)
- Imports groupés : bibliothèque standard → libs externes → packages locaux
- Accolades : K&R imposé par le compilateur (l'Allman de la règle commune est inapplicable) ; les accolades d'un `if` sont obligatoires
- Alignement des `=` dans un bloc groupé (`var (...)`, `const (...)`) et des colonnes nom, type, tag des champs de struct : tabs, pas espaces — `gofmt` aligne avec des espaces et retire la ligne vide finale : ne pas lancer `gofmt -w` sur ces fichiers sans corriger après
- Aucun commentaire sauf demande explicite
- Variables au nom explicite (`listingInput`, pas `in`)
- Pas de fonction qui ne fait qu'englober une autre sans rien ajouter : appeler directement la fonction de la bibliothèque (`strconv.Atoi`, pas un `parseInt` maison)
- Erreurs sentinelles : toutes dans `model/errors.go`, toutes utilisées ; testées avec `errors.Is`, jamais `==`
- Codes HTTP : constantes nommées `http.StatusXxx`, jamais le chiffre ; le `200` est écrit explicitement (`w.WriteHeader(http.StatusOK)` après les en-têtes, avant le corps)
- Pas de limite de corps (`MaxBytesReader`) ni de `DisallowUnknownFields` sans demande : routes d'écriture réservées aux admins
- Routes enregistrées directement dans `main.go` avec `http.HandleFunc` (pas de package `router`)
- Pas de version de dépendance inventée : laisser `go mod tidy` la résoudre
