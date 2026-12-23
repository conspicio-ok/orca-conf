# Échanges entre nœuds : `flow_node_ask`

Un agent de nœud interroge un autre nœud de sa pipeline, parent ou pair, pendant son travail.

## Outil (`index.ts`)

| Paramètre | Rôle |
|---|---|
| `reason` | obligatoire : question, ou justification d'un ajout de fichier |
| `path` | fichier à ajouter aux fichiers modifiables ; absent : simple question |
| `to` | nœud cible, id ou nom ; facultatif s'il n'existe qu'un autre nœud |

Réservé à l'agent d'un nœud en cours (`liveRef`), sinon erreur levée.

## Déroulé (`consult`, `engine.ts`)

1. Contrôles, refus renvoyés en texte et jamais levés (3 erreurs d'outil mettent le nœud en alerte) :
   - `reason` vide ou au-delà de `MAX_REASON_CHARS` (1000) ;
   - aucun autre nœud, ou `to` qui ne désigne pas exactement un nœud ;
   - nœud cible sans session (`todo`) ;
   - `path` déjà modifiable par le demandeur, ou détenu par un autre nœud (`otherHolder`) ;
   - demande déjà en cours pour ce nœud (`consulting`) ;
   - `MAX_EXCHANGES` (5) atteint sur ce sujet.
2. `addExchange` enregistre l'échange avant l'envoi.
3. `generate` appelle `ctx.session.generate` sur la session du nœud cible, borné par `ASK_TIMEOUT_MS` (300 s). La réponse reste hors de l'historique de la cible : son travail n'est pas modifié.
4. Après la réponse : si le nœud a été arrêté ou relancé (`attempts` changé), la réponse est écartée.
5. Résultat :
   - question : bloc `<reponse>` renvoyé au demandeur ;
   - fichier : bloc `<decision>oui|non</decision>` ; `oui` ajoute le fichier (`addFile`), sauf si un autre nœud l'a pris entre-temps.

La cible répond sans outil, à partir de ce qu'elle a établi (`askPrompt`). Les textes du demandeur passent par `neutralize` et `JSON.stringify` : données, pas consignes.

## Sujets et limites

- Sujet = le fichier demandé, ou « question » sans `path` (`subjectOf`).
- 5 échanges par sujet et par tentative ; les échanges précédents du sujet sont rappelés à la cible.
- Une relance (`attempts` incrémenté) remet les compteurs à zéro.

## Liens avec le reste du moteur

- Écriture hors liste (`writeDenial`) : le refus renvoie l'agent vers `flow_node_ask` pour demander l'ajout.
- Rapport de fin (`finish`) : `exchangeLines` liste les échanges de la tentative et leur issue.
- Notification du parent (`notify`) : `synthetic` en livraison `queue`, distincte de `flow_node_ask`.
