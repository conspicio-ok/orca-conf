---
name: lang-java
description: Conventions de code Java et Spring de l'utilisateur. À charger avant d'écrire, modifier ou relire un fichier .java, un pom.xml ou un build.gradle.
---

# Java

- Classes, interfaces, enums, records : `PascalCase`
- Constantes (`static final`) et valeurs d'enum : `UPPER_SNAKE_CASE`
- Imports groupés : `java.*`/`jakarta.*` → libs externes → packages du projet
- Aucun commentaire ni Javadoc sauf demande explicite
- Un type public par fichier, nom du fichier identique au type
- Packages en minuscules, sans underscore
- Pas d'import joker (`import x.*`)
- Variables au nom explicite, pas d'abréviation (`gameRepository`, pas `repo`)
- Injection par constructeur (`final` + constructeur, ou `@RequiredArgsConstructor` si Lombok est présent), jamais `@Autowired` sur un champ
- Couches Spring séparées : `controller` → `service` → `repository` ; les entités JPA ne sortent pas du service, les controllers exposent des DTO (records)
- Codes HTTP : `HttpStatus.XXX` ou `ResponseEntity.ok()`/`created()`, jamais le chiffre
- JPA : pas de N+1 — charger les relations nécessaires par `JOIN FETCH` ou `@EntityGraph`, relations en `FetchType.LAZY`
- Enums persistés en `@Enumerated(EnumType.STRING)`
- Pas de version de dépendance inventée : laisser le BOM Spring Boot la gérer, sinon vérifier la version en amont
