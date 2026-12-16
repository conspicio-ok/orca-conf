---
name: lang-typescript
description: Conventions de code TypeScript, TSX, JavaScript et JSX de l'utilisateur. À charger avant d'écrire, modifier ou relire un fichier .ts, .tsx, .js ou .jsx, ou un composant React.
---

# TypeScript / TSX / JavaScript / JSX

- Fichiers CSS, blocs de style et classes : charger aussi le skill `lang-css`
- Styles inline : propriétés camelCase, valeurs en string (`marginBottom: '1.5rem'`)
- Lors de la création d'un composant : déclarer les `const *_STYLE` vides et proposer à l'utilisateur de les remplir, sans les renseigner soi-même sauf si explicitement demandé
- `type` et `interface` : `;` après chaque membre, y compris le dernier
- Boucles : `for` classique (`for...of` sur itérables, `for (let i = 0; i < n; i++)` sur index) — `.map`, `.forEach`, `.filter` interdits — `while` réservé au C et bas niveau
- Interfaces déclarées avant le composant qui les utilise
- Props de composant : `interface` (pas `type`) avec suffix `Props` (`TitleProps`) — pas de suffix pour les shapes de données (`schema`)
- Composants : `export default function NomComposant`
- JSDoc pour les composants réutilisables : bloc `/** ... */` placé juste avant le `export default function`, structure dans cet ordre :
  1. Description courte (une ligne)
  2. `@example` avec un bloc ` ```html ` montrant le JSX complet avec toutes les props
  3. `@param propName [ default: val ]` — préciser le défaut si la prop en a un, omettre les crochets sinon
  4. `@contributor prenom` — un par ligne, toute personne ayant écrit dans la fonction

  Exemple complet :
  ```ts
  /**
   * Titre avec ligne en dessous
   * @example
   * ```html
   * <Title
   *     title="Mon Titre"
   *     subtitle="Mon Sous-Titre"
   *     action={() => setPopupOpen(true)}
   *     actionTitle="Declancheur"
   * />
   * ```
   * @param title [ default: '' ] - titre principal
   * @param subtitle - sous-titre optionnel
   * @param action - fonction déclenchée par le bouton
   * @param actionTitle - libellé du bouton
   * @contributor conspicio
   */
  ```
- Props de composant JSX : si plus de 2 props, une par ligne
- Objets de style : si plus de 2 propriétés, une par ligne
- Styles inline composés de plusieurs objets : spread directement dans `style={{}}` — pas de variable intermédiaire
- Constantes de style : typer explicitement `React.CSSProperties` + nommer en `UPPER_SNAKE_CASE` (ex. `CARD_STYLE`, `CONTENT_STYLE`)
- Styles spécifiques à un composant : constantes `React.CSSProperties` dans le fichier du composant — pas de classes dans `index.css`. Seuls les resets, utilitaires globaux (`.card`, `.page`, `.error-box`, etc.) et règles `:hover` de composants vont dans `index.css` (les pseudo-classes ne sont pas exprimables en inline style).
- Rendu conditionnel : guard clause si les branches sont structurellement différentes — conditionnel inline (`{ cond && (...) }`) si elles partagent un wrapper commun
- Async dans `useEffect` : fonction nommée déclarée puis appelée — pas d'IIFE async directe
- Pattern erreur : `(err instanceof Error) ? err.message : "Erreur Inconnue"`
- Valeurs par défaut : `??` (nullish coalescing), pas `||`
- Fetch :
  - `if (!res.ok) throw new Error(\`HTTP ${res.status}\`)`
  - Toujours `credentials: 'include'`
  - Toujours `await`, jamais `.then()` chaîné
  - `BASE_URL` importé depuis `config/constants` — jamais hardcodé
  - Dans `useEffect` : fonction `async` nommée déclarée puis appelée (pattern `UserContext`)
