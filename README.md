# ansible — orce-rice

## Prérequis

- Arch installé, démarrant, avec un réseau fonctionnel
- L'utilisateur cible existe et dispose de `sudo`
- `ansible` et `git` installés

## Usage

Pour cacher le dossier de conf :
```bash
git clone git@github.com:conspicio-ok/orca-conf.git ~/.orca-conf
cd ~/.orca-conf
```

Sur desktop :
```bash
ansible-playbook -i inventory.ini public.yml --limit desktop
```
Sur laptop :
```bash
ansible-playbook -i inventory.ini public.yml --limit laptop
```

Depuis une autre machine, vers une cible en SSH (exemple : laptop en `192.168.43.169`) :
```bash
ansible-playbook -i inventory.ini -i "192.168.43.169," -u conspicio -e aur_helper=yay -e @host_vars/laptop.yml --limit 192.168.43.169 public.yml
```
Prérequis côté cible : `sshd` actif, clé publique de la machine de contrôle dans `authorized_keys`,
`python` installé (`pacman -S python`) : tous les modules Ansible en dépendent, sans lui le playbook échoue avec `rc=127`. `--limit` est obligatoire : les plays ciblent `all`. `-e @host_vars/<machine>.yml`
remplace les variables machine, absentes pour un hôte inline.

### Options interactives (`public.yml`)

Le mot de passe sudo est demandé en premier, puis chaque groupe ci-dessous,
défaut `no` :

| Prompt | Contenu |
|---|---|
| `install_dev` | neovim, tree-sitter-cli, plugins et parsers treesitter |
| `install_android_dev` | `android-tools`, Android Studio (AUR) |
| `install_games` | Steam, Lutris, Wine, gamemode, libs 32 bits — active `multilib` |
| `install_virt` | virt-manager, QEMU, dnsmasq — ajoute l'utilisateur à `libvirt` |
| `install_creative` | Blender, Krita |
| `install_ts_web` | parsers treesitter svelte, css, js, ts (nécessite `install_dev`) |
| `install_ts_go` | parser treesitter Go (nécessite `install_dev`) |

## Structure

```
inventory.ini
public.yml
group_vars/
  all.yml
host_vars/
  desktop.yml
  laptop.yml
dotfiles/
  sway/                    config sway partagée + config.d/local (généré, ignoré)
  waybar/                  config waybar ; colors.css → ../theme/default.css
  theme/                   default.css — palette et police centralisées
  foot/                    config foot
  wlogout/                 layout, style.css et icons
  gtklock/                 config et style de l'écran de verrouillage
  scripts/                 scripts consommés par waybar
  settings/                sources C++/meson de orca-settings (build/ ignoré)
  zsh/                     zshrc — symlinké vers ~/.zshrc
  opencode/                config, agents, plugins et opencode.desktop — voir « opencode »
roles/
  sudo_askpass yay packages dotfiles settings services shell neovim
```

## Inventaire et variables par machine

| Variable | Rôle |
|---|---|
| `sway_keyboard_layout` | `us` (défaut, QWERTY) ou `fr` |
| `sway_touchpad` | booléen — rend un bloc `input type:touchpad` |
| `sway_output` | ligne `output …` brute ; absente, sway auto-détecte |
| `sway_key_repeat_delay` / `sway_key_repeat_rate` | défauts 300 / 50 |

## Dotfiles

Une config réelle préexistante est déplacée dans `~/.config.bak/<app>` avant la pose du
lien, arborescence conservée, jamais supprimée. Une config déjà symlinkée est laissée
telle quelle.

Apps symlinkées : `waybar`, `sway`, `foot`, `wlogout`, `gtklock`, `theme`. `theme` porte la
palette et la police, lues à l'exécution par `orca-settings` (`~/.config/theme/default.css`)
et par waybar (`colors.css` est un symlink vers ce fichier).

`config.jsonc` de waybar est partagé par les deux machines, batterie comprise : sur la tour,
sans batterie, le module se masque tout seul — aucun overlay machine-locale n'est nécessaire.

## Rôles

| Rôle | Effet |
|---|---|
| `sudo_askpass` | ouvre le canal sudo utilisé par yay et makepkg, retiré en fin de run |
| `yay` | installe l'AUR helper depuis les sources si absent |
| `packages` | paquets pacman/AUR — core, machine, groupes optionnels ; active `multilib` si gaming |
| `dotfiles` | symlinks des apps migrées, `~/.zshrc`, config SSH, fragment sway |
| `services` | active les services systemd système et utilisateur, `ly` |
| `shell` | zsh en shell par défaut, configs root, `/usr/local/bin/nv` |
| `settings` | compile `dotfiles/settings/` (meson) et installe `orca-settings` dans `~/.local/bin` — appelé par `dotfiles` |
| `neovim` | plugins (nvim-tree, plenary, gitgraph, treesitter), parsers, timer mensuel — sous `install_dev` |

## opencode

Installation manuelle, hors ansible.

### Prérequis

| Élément | Installation |
|---|---|
| CLI `claude` | `curl -fsSL https://claude.ai/install.sh \| bash` — installe `~/.local/bin/claude` ([doc](https://code.claude.com/docs/en/setup)) |
| `foot` | terminal lancé par `opencode.desktop` |
| Logseq (graphe base de données) | utilisé par l'agent `mathilde` |
| `~/CLAUDE.md`, `~/CLAUDE.local.md` | prompt système de l'agent `orca` |
| `~/.config/opencode/skills/lang-*` | conventions par langage lues par l'agent `roger` ; règles communes dans `agents/roger.md` |
| `~/memory/` | mémoire lue par les agents |

### Installation

```bash
curl -fsSL https://opencode.ai/v2/install | bash -s -- --version 2.5.0 --no-modify-path
```

`--no-modify-path` empêche l'installeur d'écrire dans `~/.zshrc`, qui est un lien vers ce dépôt.
Le binaire est `~/.opencode/bin/opencode`.

Depuis `~/.orca-conf` :

```bash
mkdir -p ~/.config ~/.local/share/applications
ln -sn ~/.orca-conf/dotfiles/opencode ~/.config/opencode
ln -s ~/.config/opencode/opencode.desktop ~/.local/share/applications/opencode.desktop
```

Si une cible existe déjà, la déplacer avant : `ln` ne l'écrase pas, et un dossier
`~/.config/opencode` existant recevrait le lien à l'intérieur.

### Variables

| Variable | Valeur | Obtention |
|---|---|---|
| `PATH` | ajouter `$HOME/.opencode/bin` | dossier créé par l'installeur |
| `OPENCODE_CLAUDE_PATH` | `$HOME/.local/bin/claude` | installation de la CLI `claude` |
| `CLAUDE_CODE_OAUTH_TOKEN` | contenu de `~/.config/agents/CLAUDE_LONG_TOKEN` | `claude setup-token` |
| `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT` | `1` | valeur fixe |

`opencode.desktop` pose ces quatre variables, rien n'est à ajouter dans `~/.zshrc`. opencode se
lance depuis le menu ; en terminal, utiliser le chemin complet `~/.opencode/bin/opencode`.

`OPENCODE_DISABLE_CLAUDE_CODE_PROMPT=1` ignore les `CLAUDE.md` chargés automatiquement ;
`orca` reçoit le sien par `opencode.jsonc`. `OPENCODE_DISABLE_CLAUDE_CODE=1` ignore en plus les
skills `.claude` ([doc](https://opencode.ai/docs/rules)).

Le service en arrière-plan garde l'environnement du client qui l'a démarré : après un
changement de variable ou de clé, `~/.opencode/bin/opencode service stop` puis relancer depuis
le menu.

### Clés

Une clé par fichier dans `~/.config/agents/`, hors dépôt :

| Fichier | Obtention |
|---|---|
| `MISTRAL_API_KEY` | [console.mistral.ai/api-keys](https://console.mistral.ai/api-keys) — affichée une seule fois ([doc](https://docs.mistral.ai/getting-started/quickstarts/studio/activate-and-generate-api-key)) |
| `CLAUDE_LONG_TOKEN` | `claude setup-token` — abonnement Claude requis, valable un an ([doc](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token)) |
| `LOGSEQ_API_KEY` | Logseq : activer le serveur API HTTP, créer un jeton dans « Authorization tokens », démarrer le serveur sur `127.0.0.1:12315` ([doc](https://github.com/logseq/docs/blob/master/pages/Local%20Http%20server.md)) |

Écriture sans affichage ni trace dans l'historique, en remplaçant `NOM` par le nom du fichier :

```bash
mkdir -p -m 700 ~/.config/agents
(umask 077; printf 'Clé : '; read -rs key; printf '%s' "$key" > ~/.config/agents/NOM)
```

`dotfiles/opencode/service.json` est propre à la machine et ignoré par git. Ne pas y placer de
clé avec `opencode service set env`.

### Premier lancement

`roger` utilise `mistral/zai-glm-5-3-flash#high`, déclaré dans `agents/roger.md`. `orca` utilise le modèle par défaut de `opencode.jsonc`.

