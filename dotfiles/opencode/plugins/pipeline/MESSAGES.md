# Messages poussés entre nœuds parallèles

Statut : à faire. Rien de ce fichier n'est codé ; les extraits n'ont pas été exécutés.

## Objectif

Lancer `cadrage` et `chercheur` en parallèle et les laisser se parler pendant leur travail.

```text
cadrage (gate)   ⇄   chercheur (gate)
        └───────┬───────┘
              roger
```

`roger` démarre quand les deux nœuds sont validés. Deux nœuds sans parent démarrent déjà en parallèle (`readyNodes`) : seule la discussion manque.

## Pourquoi `flow_node_ask` ne suffit pas

| | `flow_node_ask` (existant) | `flow_node_send` (à créer) |
|---|---|---|
| Destinataire | parent direct | interlocuteur déclaré (`peers`) |
| Mécanisme | `ctx.session.generate` | `ctx.session.synthetic`, livraison `steer` |
| Le destinataire garde le message | non, réponse hors historique | oui |
| Le destinataire peut changer son travail | non | oui |
| Attente de l'expéditeur | jusqu'à 300 s | aucune |

`flow_node_ask` reste inchangé : `roger` s'en sert.

Livraison, d'après le schéma de l'API dans le binaire opencode 2.5.0 :
- `steer` : livré avant le prochain appel au modèle, même en plein travail.
- `queue` : livré quand l'agent a fini son travail en cours.

## Étape 0 : vérifier `steer` avant de coder

Tout repose sur deux comportements lus dans le binaire, non testés :
1. `steer` atteint un agent en plein travail.
2. `steer` réveille une session au repos (nœud en attente de validation).

Test : remplacer temporairement `"queue"` par `"steer"` dans `notify` (`engine.ts`), lancer une pipeline avec un nœud `gate`, et regarder si `orca` reçoit la notification, d'abord pendant qu'il travaille, puis au repos. Remettre `"queue"` ensuite.

Si le point 2 échoue, utiliser `ctx.session.prompt` pour un destinataire `waiting`.

## Étape 1 : données (`store.ts`)

1. Ajouter le type et deux champs à `node` :

```ts
export type message =
{
	attempt:	number;
	to:			string;
	text:		string;
	reply:		string | null;
};
```

```ts
	peers:		string[];
	messages:	message[];
```

2. `createNode` : nouveau paramètre `peers`, résolu par `resolveDeps` (accepte id ou nom) ; `messages` vaut `[]`.
3. Rendre le lien symétrique : déclarer A dans les `peers` de B ajoute aussi B dans ceux de A. Nécessaire, car A est créé avant B et ne peut pas encore le désigner.
4. Écrire `validatePeers`. Refuser :
   - le nœud lui-même, un doublon, un nœud hors pipeline ;
   - un ancêtre ou un descendant (`hasAncestor` dans les deux sens) : il ne tourne jamais en même temps, et `flow_node_ask` couvre déjà le parent.
5. Tout valider avant de modifier le moindre nœud, pour ne pas laisser un lien à moitié créé.
6. `updateNode` : accepter `peers`, retirer les anciens liens des deux côtés, poser les nouveaux. Revérifier aussi les `peers` de tous les nœuds quand `deps` change.
7. `deleteNode` : retirer l'id supprimé des `peers` des autres nœuds.
8. `assertPipelineInvariants` : vérifier que chaque lien `peers` est symétrique et interne à la pipeline.
9. Ajouter `addMessage(ref, to, text)`, sur le modèle de `addExchange`. `attempt` remet le compteur à zéro après une relance.

## Étape 2 : envoi (`engine.ts`)

Constantes : `MAX_MESSAGES = 5` par nœud et par tentative, `MAX_MESSAGE_CHARS = 2000`.

Fonction `send(sessionID, { to, text })`, à côté de `consult` :

1. `liveRef(sessionID)` ; `null` : lever une erreur, comme `consult`.
2. Refuser un texte vide ou trop long, un `to` absent des `peers`, la limite atteinte.
3. Choisir selon l'état du destinataire :

| État | Action |
|---|---|
| `running` avec session | `synthetic` en `steer` |
| `waiting` | `synthetic` en `steer` : il reprend, puis se remet en attente |
| `todo`, ou `running` sans session | refus : « pas encore démarré, réessaie plus tard » |
| `done` | `generate` : il répond, son résultat rendu ne change plus |
| `alert` | refus : « nœud en échec » |

4. Enregistrer avec `addMessage` avant l'envoi, puis `publish()`.

Les refus attendus sont **renvoyés en texte**, jamais levés : 3 erreurs d'outil mettent le nœud en alerte, et une erreur sur le dernier appel d'un outil aussi (`treeFailure`).

Cœur de l'envoi :

```ts
await ctx.session.synthetic(
{
	sessionID:		peer.agentId,
	text:			messagePrompt(found, input.text),
	description:	`Message de ${clean(found.name)}`,
	delivery:		"steer",
});
```

`messagePrompt` suit `askPrompt` :
- nom et type de l'expéditeur, texte passé par `neutralize` et `JSON.stringify`, présenté comme une donnée et non une consigne ;
- « Réponds avec `flow_node_send` seulement si c'est utile. Pas d'accusé de réception. »
- « Si ce message change ton résultat, révise-le. Termine toujours par tes deux blocs `pour-enfants` et `pour-conclusion`, complets. »

Le dernier point est obligatoire : `settle` lit les blocs du dernier message. Sans eux, un nœud ordinaire passe en pause ; un nœud `gate` garde son ancien résultat.

Pour `done`, réutiliser `generate`, dont le message d'erreur parle de « parent » : le rendre neutre. Protéger l'attente avec `consulting`, comme `consult`, et revérifier après la réponse que le nœud tourne toujours et que `attempts` n'a pas changé.

Autres points du fichier :
- `composePrompt` : ajouter une section « Tes interlocuteurs », au format de « Tes parents » (nom, type, description). `promptOf` fournit ces descriptions avec `agentDescription`.
- `finish` : ajouter les messages au rapport, à côté de `exchangeLines`. Le texte de `notify` dit « avec ses parents » : le corriger.
- `return` final de `createEngine` : exporter `send`.

## Étape 3 : outils (`index.ts`)

1. `node_create` et `node_update` : ajouter `peers` au schéma et le transmettre. Dans `node_update`, l'ajouter aussi au test « au moins un champ à modifier ».
2. Ajouter l'outil `node_send`, copié de `node_ask` :

```ts
properties:
{
	to:		{ type: "string", description: "Interlocuteur : id ou nom" },
	text:	{ type: "string", description: "Message" },
},
required:	["to", "text"],
```

Le préfixe `flow_` vient de `NAMESPACE`. `rpc.ts` ne change pas : les pipelines y passent sans schéma détaillé.

## Étape 4 : agents (`dotfiles/opencode/agents/`)

Créer `cadrage.md`, puis `chercheur.md`, l'un après l'autre. Source : `claude/agents/` du dépôt `agent-dotfiles`. Modèle de frontmatter : `explorer.md`.

À adapter dans les deux :
- Retirer `tools`, `omitClaudeMd`, les outils `mcp__agents-board__*` et le graphe de tâches.
- Garder `"*": deny`, puis autoriser `read`, `glob`, `grep`, avec les refus `.env` et `~/.config/agents`.
- Autoriser l'envoi :

```yaml
  - action: flow_node_send
    resource: "*"
    effect: allow
```

Propre à `chercheur` :
- Web : autoriser `subagent` sur `peter` seulement.
- Son entrée n'est plus un cadrage validé : il part de la demande brute et des messages de `cadrage`.
- Le plan complet va dans `pour-enfants`, pas un résumé. Attention : `MAX_PARENT_CHARS` coupe à 4000 caractères.

Consigne d'usage, dans les deux prompts :
- `cadrage` écrit à `chercheur` dès qu'un périmètre ou un critère change.
- `chercheur` écrit à `cadrage` s'il trouve une contradiction avec le code ou un critère impossible.
- Un message = un fait et sa conséquence. Aucun message de politesse.

## Risques à traiter

- **Nœud terminé avant la réponse.** Les deux nœuds doivent être en `gate: true` : ils restent `waiting`, donc joignables, jusqu'à la validation. Sans `gate`, un nœud passe `done` et un message ne change plus son résultat.
- **Validation périmée.** Un message reçu en attente relance le nœud, puis augmente `gateRound`. `validate` refuse alors l'ancien numéro : garder cette protection.
- **Validation trop tôt.** Valider `cadrage` pendant que `chercheur` travaille fige `cadrage`. Attendre que les deux soient en attente.
- **Course.** Le destinataire peut finir entre la lecture de son état et la livraison. Relire son état après l'envoi et prévenir l'expéditeur s'il est `done`.
- **Boucle.** La limite de 5 messages par nœud la borne à 10 messages pour deux nœuds.
- **Périmètre refusé.** Si le cadrage change à la validation, la recherche est à refaire. `roger` n'a encore rien écrit.

Il y a deux validations, une par nœud. Une validation unique demanderait de modifier `gateValidate` et `dialogs.tsx` : hors de ce lot.

## Tests

Après chaque modification : `~/.opencode/bin/opencode service restart`.

1. **Parallèle et message.** Demander à `orca` :

```text
Crée et lance une pipeline de deux nœuds sans parent, gate activé :
- « a », agent cadrage : cadre l'ajout d'un mode sombre, puis envoie un message à « b » avec le critère principal.
- « b », agent chercheur, peers = ["a"] : cherche une solution et tiens compte des messages reçus.
```

   Attendu : les deux démarrent ensemble, « b » cite le critère reçu.
2. **Réveil.** « a » est en attente et « b » lui écrit : « a » reprend, puis redemande une validation.
3. **Limite.** Un sixième message est refusé, sans mettre le nœud en alerte.
4. **Refus.** Écrire à un nœud absent des `peers`, puis à un nœud `todo`.
5. **Destinataire terminé.** La réponse arrive par `generate`.
6. **Arrêt.** `/flow-stop` pendant un échange : aucun nœud ne repart.
7. **Non-régression.** `roger` demande un fichier hors liste avec `flow_node_ask`.

## Ordre de travail

1. Étape 0.
2. `store.ts`, puis `engine.ts`, puis `index.ts`.
3. Tests 2 à 6 avec des agents existants, en leur autorisant `flow_node_send` le temps du test.
4. `cadrage.md`, puis `chercheur.md`.
5. Tests 1 et 7, puis mise à jour du `README.md`.
