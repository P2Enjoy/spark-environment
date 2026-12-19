# @spec docs/BACKLOG.md#SPK-01 · docs/DAT.md §10 (Decoupage du monorepo)
# Commandes de haut niveau du monorepo. Les cibles Python et TypeScript sont
# volontairement separees : deux livrables, deux chaines d'outillage.

SPARKD := services/sparkd
VENV   := $(SPARKD)/.venv
PY     := $(VENV)/bin/python

.PHONY: help bootstrap sparkd-install sparkd-test sparkd-run webui-install \
        contract contract-check hooks test gestes e2e captures manuel runDev runProd seed build clean \
        forge-vm forge-vm-campagne s3-minio runDevFactice

help:
	@echo "bootstrap       installe les dependances des deux livrables"
	@echo "sparkd-install  cree le venv et installe le runtime serveur"
	@echo "sparkd-test     tests unitaires du runtime serveur"
	@echo "sparkd-run      lance sparkd en local sur 127.0.0.1:9876"
	@echo "webui-install   installe les dependances de la console"
	@echo "contract        regenere le contrat d'API et ses types"
	@echo "contract-check  echoue si le contrat committe a derive du code"
	@echo "runDev          pile de developpement : la Forge reelle d'une VM (cloud-init du depot) + console (SPK-138)"
	@echo "runDevFactice   ANCIENNE pile : sparkd factice + console + MinIO + seed. Diagnostic seulement (DAT §28.7), destinee a disparaitre (SPK-138, phase 5)"
	@echo "runProd         console d exploitation seule : inventaire du poste, tunnels SSH"
	@echo "seed            recree le registre de developpement et le peuple"
	@echo "gestes          parcours navigateur des gestes d'administration"
	@echo "e2e             parcours complets contre la pile reelle"
	@echo "manuel          reproduit les illustrations du manuel utilisateur"
	@echo "captures        captures d'interface, a OBSERVER (CLAUDE.md §16)"
	@echo "forge-vm        Forge du cloud-init dans une VM, redemarree pour de vrai (SPK-129)"
	@echo "forge-vm-campagne  toutes les epreuves de la machine, groupe par groupe (SPK-138, longue : des heures)"
	@echo "s3-minio        les faits du protocole S3 contre trois MinIO ephemeres (SPK-160)"
	@echo "test            toutes les suites de tests"
	@echo "build           build de tous les paquets"

bootstrap: sparkd-install webui-install

sparkd-install:
	python3 -m venv $(VENV)
	$(PY) -m pip install --quiet --upgrade pip
	$(PY) -m pip install --quiet -e "$(SPARKD)[dev]"

sparkd-test:
	$(PY) -m pytest $(SPARKD)/tests -q

sparkd-run:
	$(PY) -m sparkd

webui-install:
	pnpm install

contract:
	$(PY) scripts/contract.py
	pnpm --filter @spark/contract generate

contract-check:
	$(PY) scripts/contract.py check

# SPK-17 · §23 : la garde du contrat, posée sur CE dépôt. `core.hooksPath` plutôt
# qu'une copie dans `.git/hooks` : une copie se périme en silence dès que le hook
# change, et personne ne s'en aperçoit.
hooks:
	git config core.hooksPath .githooks
	@echo "Garde posée : le contrat est vérifié avant chaque push."
	@echo "Elle ne protège QUE ce poste, et « git push --no-verify » la contourne."

# Pile de developpement (docs/DAT.md §28). Deux processus, aucun service a
# orchestrer : aucun demon Docker n'est requis.
# SPK-138 · docs/DAT.md §28.8, phase 1 : la pile de developpement est la Forge REELLE de la machine
# virtuelle du banc — cloud-init du depot, roue de l'arbre de travail —, sans Spark temoin ni redemarrage
# de verification (`--rapide`), avec la console a part branchee sur elle, jusqu'a Ctrl-C. Les disques de la
# machine vont dans .dev/ (sur disque : /tmp est un tmpfs de 19 Gio, donc de la RAM). La machine tient le
# verrou des epreuves lourdes : UNE seule a la fois (CLAUDE.md §15 bis).
runDev:
	mkdir -p .dev
	$(PLAFOND) node e2e/forge-vm/redemarrage.mjs --garder --rapide --travail $(CURDIR)/.dev

# L'ancienne pile (SPK-23) : sparkd FACTICE, console, MinIO, seed. Elle reste tant que le seed, les parcours
# et les captures qui en dependent n'ont pas migre (DAT §28.8, phases 2 a 4) ; elle ne valide aucune unite.
runDevFactice:
	./scripts/dev.sh up

seed:
	./scripts/dev.sh seed

# Console d'EXPLOITATION (CLAUDE.md §3). Elle n'est pas la pile de developpement
# sans le mot « dev » : c'est un processus, pas deux.
#
#   runDev  : la Forge REELLE d'une machine virtuelle + console a part (SPK-138) ; runDevFactice : l'ancienne pile
#   runProd : la console SEULE, inventaire du poste, tunnels vers de vraies Forges
#
# Aucun sparkd ne tourne ici : la console en atteint un par tunnel SSH, sur la
# machine qui le porte.
#
# SPK-117 · docs/DAT.md §62.1 : c'est le LANCEUR qui démarre l'hôte, pour que
# le bouton « Redémarrer la console » ait quelqu'un pour le relancer. Le pid ne
# change pas : `sparkui status` et `stop` désignent toujours la console. Lancer un sparkd local en croyant faire de la production
# donnerait une console qui administre un registre vide.
#
# Le PORT differe de celui de runDev, et ce n'est pas un detail : les deux
# cibles servent deux consoles differentes — l'une sur un sparkd factice,
# l'autre sur de vraies Forges — et l'on veut pouvoir comparer les deux a
# l'ecran. Un port partage obligeait a en arreter une pour voir l'autre.
runProd: SPARK_CONSOLE_PORT ?= 5175
runProd:
	@echo "Console d'exploitation — http://127.0.0.1:$(SPARK_CONSOLE_PORT)"
	@echo "Inventaire : $${SPARK_CONSOLE_STATE:-$$HOME/.config/spark/servers.json}"
	@echo "Aucun sparkd local : les Forges sont atteintes par tunnel SSH."
	cd apps/webui && SPARK_CONSOLE_PORT=$(SPARK_CONSOLE_PORT) node host/lanceur.js

# Les parcours navigateur font partie de la campagne : un test hors campagne
# cesse d'etre execute, puis cesse d'etre vrai.
gestes:
	$(PLAFOND) node --test e2e/gestes.test.mjs

# Parcours E2E : le harnais monte SA pile (docs/DAT.md §29.2). Sequentiel, car
# les parcours partagent un navigateur et une pile.
# CLAUDE.md §15 bis · docs/DAT.md §29.8 : une épreuve lourde tourne dans un
# scope systemd PLAFONNÉ. Un emballement est tué à la borne par le noyau, jamais
# la machine. Mesuré le 2026-09-17 : un seul harnais a atteint 27 Go et mis le
# poste à genoux trois fois. Aucun réglage ne relève la borne.
PLAFOND := systemd-run --user --scope -q -p MemoryMax=8G -p MemorySwapMax=0

e2e:
	$(PLAFOND) node --test --test-concurrency=1 e2e/parcours.test.mjs e2e/mises-a-jour.test.mjs e2e/depot-cle.test.mjs e2e/changement-serveur.test.mjs e2e/identite-amorcage.test.mjs e2e/amorcage-git.test.mjs e2e/domaine-externe.test.mjs e2e/recreation-env.test.mjs

# Un seul parcours, par son nom : make e2e-un NOM="isoler le parc"
e2e-un:
	$(PLAFOND) node --test --test-concurrency=1 --test-name-pattern="$(NOM)" e2e/parcours.test.mjs

captures:
	$(PLAFOND) node e2e/captures.mjs

# Une preuve sur FORGE RÉELLE (e2e/forge-reelle/*.mjs), contre la console déjà
# ouverte : make forge-reelle SCRIPT=spk109-isolation ARGS="redaction-devis 10.77.0.16 oauth.lelabs.tech"
forge-reelle:
	$(PLAFOND) node e2e/forge-reelle/$(SCRIPT).mjs $(ARGS)

# SPK-129 · DAT §51.5 : une Forge montée par le cloud-init du dépôt, dans une VM
# du poste, redémarrée pour de vrai. Épreuve LOURDE (6 Gio) : le verrou la prend.
# make forge-vm                       roue construite depuis l'arbre de travail
# make forge-vm ARGS="--roue <x.whl>" une roue donnée — la preuve rouge d'avant
forge-vm:
	$(PLAFOND) node e2e/forge-vm/redemarrage.mjs $(ARGS)

# SPK-138 · DAT §28.8 : TOUTES les epreuves de la machine, groupees par demarrage,
# UN groupe a la fois (une machine fraiche par groupe). Longue : des heures.
# make forge-vm-campagne                       tous les groupes
# make forge-vm-campagne ARGS="--liste"        imprime les groupes, ne lance rien
# make forge-vm-campagne ARGS="--groupe 6"     un seul groupe
# make forge-vm-campagne ARGS="--depuis 6"     reprise apres un rouge
forge-vm-campagne:
	scripts/campagne-machine.sh $(ARGS)

# SPK-160 · DAT §67.13 : les faits du protocole S3 (V1 a V11), contre trois MinIO
# ephemeres sur la boucle locale. Rouge si un fait mesure cesse de tenir : c'est ce qui
# garde le DAT vrai. Pas de VM ; docker, openssl et le venv de sparkd suffisent.
s3-minio:
	node e2e/s3/spk160-minio.mjs $(ARGS)

# Les illustrations du manuel sont PRODUITES depuis l'application (DAT §30.1),
# jamais collectees a la main.
manuel:
	$(PLAFOND) node e2e/manuel.mjs

test: sparkd-test contract-check
	pnpm -r test
	$(MAKE) gestes
	$(MAKE) e2e
	node --test e2e/manuel.test.mjs

build:
	pnpm -r build

clean:
	rm -rf $(VENV) node_modules apps/*/node_modules packages/*/node_modules
