/**
 * Une fabrique IndexedDB en mémoire, pour les tests du magasin des copies
 * hors ligne (#2048).
 *
 * jsdom n'a pas IndexedDB, et la décision 10 du propriétaire n'admet aucune
 * dépendance nouvelle (ni `fake-indexeddb`, ni `idb`). Elle ne fait que ce
 * dont `resources/js/Utils/copiesHorsLigne.js` se sert : `open` et sa mise à
 * niveau, `objectStoreNames.contains`, `createObjectStore` (clé dans
 * l'enregistrement ou à part), `transaction`, et sur un magasin `get`, `put`,
 * `delete`, `clear` et `getAll`, plus une connexion que le navigateur ferme
 * de lui-même (`close`, puis `InvalidStateError` à chaque transaction).
 * Elle tient les trois règles d'IndexedDB dont la barrière de la purge
 * dépend, pour qu'un test tombe là où un navigateur tomberait :
 *
 * - une transaction est tout ou rien : annulée, rien de ce qu'elle a écrit ne
 *   reste ;
 * - les transactions d'une base passent l'une après l'autre, dans l'ordre où
 *   elles ont été créées ;
 * - une transaction n'accepte de requête que pendant la tâche qui l'a créée
 *   et pendant le rappel d'une de ses requêtes, microtâches comprises. Une
 *   requête faite après avoir attendu autre chose (le chiffrement, une
 *   minuterie) lève `TransactionInactiveError`, et la transaction se valide
 *   dès qu'elle n'a plus rien à faire.
 *
 * Chaque valeur rangée ou lue est recopiée (`structuredClone`), comme
 * IndexedDB la recopie. `bases` montre ce qui est rangé, pour qu'un test le
 * lise ou le falsifie.
 */

/** Une tâche plus tard : après les microtâches en attente. */
const uneTache = (rappel) => setTimeout(rappel, 0)

class DemandeSimulee {
    constructor() {
        this.result = undefined
        this.error = null
        this.readyState = 'pending'
        this.onsuccess = null
        this.onerror = null
        this.onupgradeneeded = null
        this.onblocked = null
    }

    reussir(resultat) {
        this.result = resultat
        this.readyState = 'done'
        this.onsuccess?.({ type: 'success', target: this })
    }

    echouer(erreur) {
        this.error = erreur
        this.readyState = 'done'
        this.onerror?.({ type: 'error', target: this, preventDefault() {} })
    }
}

class MagasinSimule {
    constructor(transaction, nom) {
        this.transaction = transaction
        this.nom = nom
    }

    get donnees() {
        return this.transaction.base.magasins.get(this.nom)
    }

    /**
     * Une requête de ce magasin : elle échoue d'abord quand la panne déclarée
     * (`declarerUnePanne`) la désigne, comme un quota atteint ou un disque
     * qui refuse.
     */
    demander(methode, operation) {
        return this.transaction.requete(() => {
            const panne = this.transaction.base.panne?.(this.nom, methode, this.transaction.mode)

            if (panne) {
                throw panne
            }

            return operation()
        })
    }

    get(cle) {
        return this.demander('get', () => structuredClone(this.donnees.enregistrements.get(cle)))
    }

    getAll() {
        return this.demander('getAll', () =>
            [...this.donnees.enregistrements.entries()]
                .sort(([premiere], [seconde]) => (premiere < seconde ? -1 : 1))
                .map(([, valeur]) => structuredClone(valeur)),
        )
    }

    put(valeur, cle) {
        this.transaction.exigerLEcriture()

        const { cheminDeLaCle } = this.donnees
        const cleRangee = cheminDeLaCle === null ? cle : valeur?.[cheminDeLaCle]

        if (cleRangee === undefined || (cheminDeLaCle !== null && cle !== undefined)) {
            throw new DOMException('Clé absente ou donnée deux fois', 'DataError')
        }

        const copie = structuredClone(valeur)

        return this.demander('put', () => {
            this.donnees.enregistrements.set(cleRangee, copie)

            return cleRangee
        })
    }

    delete(cle) {
        this.transaction.exigerLEcriture()

        return this.demander('delete', () => {
            this.donnees.enregistrements.delete(cle)
        })
    }

    clear() {
        this.transaction.exigerLEcriture()

        return this.demander('clear', () => {
            this.donnees.enregistrements.clear()
        })
    }
}

class TransactionSimulee {
    constructor(base, noms, mode) {
        this.base = base
        this.noms = noms
        this.mode = mode
        this.error = null
        this.oncomplete = null
        this.onabort = null
        this.onerror = null
        this.active = true
        this.finie = false
        this.demarree = false
        this.pompeEnCours = false
        this.operations = []
        this.instantane = null

        const precedente = base.file

        base.file = new Promise((liberer) => {
            this.liberer = liberer
        })
        precedente.then(() => this.demarrer())
        uneTache(() => this.rendreLaMain())
    }

    objectStore(nom) {
        if (!this.noms.includes(nom)) {
            throw new DOMException(`Le magasin ${nom} n’est pas dans la transaction`, 'NotFoundError')
        }

        return new MagasinSimule(this, nom)
    }

    exigerLEcriture() {
        if (this.mode !== 'readwrite') {
            throw new DOMException('Transaction en lecture seule', 'ReadOnlyError')
        }
    }

    requete(operation) {
        if (!this.active || this.finie) {
            throw new DOMException('La transaction n’accepte plus de requête', 'TransactionInactiveError')
        }

        const demande = new DemandeSimulee()

        this.operations.push({ operation, demande })
        this.pomper()

        return demande
    }

    demarrer() {
        if (this.finie) {
            this.liberer()

            return
        }

        this.demarree = true
        this.instantane = new Map(
            this.noms.map((nom) => [nom, structuredClone(this.base.magasins.get(nom).enregistrements)]),
        )
        this.pomper()
        this.peutEtreValider()
    }

    pomper() {
        if (!this.demarree || this.pompeEnCours || this.finie || this.operations.length === 0) {
            return
        }

        this.pompeEnCours = true

        uneTache(() => {
            this.pompeEnCours = false

            if (this.finie) {
                return
            }

            const { operation, demande } = this.operations.shift()
            let resultat
            let erreur = null

            try {
                resultat = operation()
            } catch (exception) {
                erreur = exception
            }

            this.active = true

            if (erreur === null) {
                demande.reussir(resultat)
            } else {
                demande.echouer(erreur)
                // L'évènement `error` remonte de la requête à la transaction, avant qu'elle ne s'annule :
                // son `error` est encore nul.
                this.onerror?.({ type: 'error', target: demande })
                this.annuler(erreur)
            }

            uneTache(() => this.rendreLaMain())
        })
    }

    rendreLaMain() {
        this.active = false
        this.pomper()
        this.peutEtreValider()
    }

    peutEtreValider() {
        if (!this.demarree || this.finie || this.active || this.pompeEnCours || this.operations.length > 0) {
            return
        }

        this.finie = true
        this.liberer()
        uneTache(() => this.oncomplete?.({ type: 'complete', target: this }))
    }

    abort() {
        if (this.finie) {
            throw new DOMException('Transaction déjà finie', 'InvalidStateError')
        }

        // Annulée par le script, une transaction garde `error` nul, comme dans un navigateur.
        this.annuler(null)
    }

    annuler(erreur) {
        if (this.finie) {
            return
        }

        this.finie = true
        this.error = erreur

        if (this.instantane !== null) {
            for (const [nom, enregistrements] of this.instantane) {
                this.base.magasins.get(nom).enregistrements = enregistrements
            }
        }

        if (this.demarree) {
            this.liberer()
        }

        uneTache(() => this.onabort?.({ type: 'abort', target: this }))
    }
}

class ConnexionSimulee {
    constructor(base) {
        this.base = base
        this.fermee = false
        this.enMiseANiveau = false
        this.onversionchange = null
        this.onclose = null
        this.transactionsRefusees = 0
    }

    get objectStoreNames() {
        const noms = [...this.base.magasins.keys()]

        return { contains: (nom) => noms.includes(nom), length: noms.length }
    }

    createObjectStore(nom, { keyPath = null } = {}) {
        if (!this.enMiseANiveau) {
            throw new DOMException('Hors d’une mise à niveau', 'InvalidStateError')
        }

        this.base.magasins.set(nom, { cheminDeLaCle: keyPath, enregistrements: new Map() })
    }

    transaction(noms, mode = 'readonly') {
        if (this.fermee) {
            this.transactionsRefusees += 1

            throw new DOMException('Connexion fermée', 'InvalidStateError')
        }

        const liste = typeof noms === 'string' ? [noms] : [...noms]

        for (const nom of liste) {
            if (!this.base.magasins.has(nom)) {
                throw new DOMException(`Le magasin ${nom} n’existe pas`, 'NotFoundError')
            }
        }

        return new TransactionSimulee(this.base, liste, mode)
    }

    close() {
        this.fermee = true
    }

    /**
     * Ce que fait le navigateur quand il ferme lui-même la connexion : le
     * stockage de l'origine effacé ou évincé, le serveur d'IndexedDB perdu.
     * `close` est émis, sauf quand on le dit muet : une perte que la page
     * n'apprend qu'à sa transaction suivante.
     *
     * @param {{ muette?: boolean }} [options]
     */
    perdre({ muette = false } = {}) {
        this.fermee = true

        if (!muette) {
            this.onclose?.({ type: 'close', target: this })
        }
    }
}

/**
 * Une fabrique neuve, sans aucune base : un appareil sur lequel rien n'a
 * encore été rangé. Les onglets d'un même appareil partagent la même.
 *
 * `perdreLesConnexions` ferme chaque connexion ouverte comme le navigateur
 * la ferme de lui-même (`close`), ou sans rien dire (`{ muette: true }`) ;
 * `connexions` les rend toutes, chacune avec le nombre de transactions
 * qu'elle a refusées une fois fermée. `declarerUnePanne` fait échouer les
 * requêtes qu'on désigne (quota atteint, disque refusé) : l'erreur arrive à
 * la requête, puis à la transaction, qui s'annule.
 *
 * @returns {{
 *   open: (nom: string, version?: number) => DemandeSimulee,
 *   bases: Map<string, { version: number, magasins: Map<string, { cheminDeLaCle: string | null, enregistrements: Map<unknown, unknown> }> }>,
 *   ouvertures: () => number,
 *   connexions: () => ConnexionSimulee[],
 *   declarerUnePanne: (decider: ((magasin: string, methode: string, mode: string) => Error | null | undefined) | null) => void,
 *   perdreLesConnexions: (options?: { muette?: boolean }) => void,
 *   enregistrements: (base: string, magasin: string) => Map<unknown, unknown>,
 *   auRepos: () => Promise<void>,
 * }}
 */
export const creerUneFabriqueEnMemoire = () => {
    const bases = new Map()
    const connexions = []
    let ouvertures = 0
    let panne = null

    return {
        /**
         * Déclare ce qui échoue : `decider(magasin, methode, mode)` rend
         * l'erreur d'une requête (un `DOMException`, `QuotaExceededError`
         * par exemple), ou rien. La transaction s'annule alors, comme dans
         * un navigateur. `declarerUnePanne(null)` rétablit tout.
         *
         * @param {((magasin: string, methode: string, mode: string) => Error | null | undefined) | null} decider
         */
        declarerUnePanne: (decider) => {
            panne = decider
        },
        open(nom, version = 1) {
            const demande = new DemandeSimulee()

            ouvertures += 1

            uneTache(() => {
                if (!bases.has(nom)) {
                    bases.set(nom, { version: 0, magasins: new Map(), file: Promise.resolve() })
                }

                const base = bases.get(nom)

                base.panne = (...arguments_) => panne?.(...arguments_)

                if (version < base.version) {
                    demande.echouer(new DOMException('Version plus ancienne que la base', 'VersionError'))

                    return
                }

                const connexion = new ConnexionSimulee(base)

                connexions.push(connexion)
                demande.result = connexion

                if (version > base.version) {
                    const ancienne = base.version

                    base.version = version
                    connexion.enMiseANiveau = true
                    demande.onupgradeneeded?.({ oldVersion: ancienne, newVersion: version, target: demande })
                    connexion.enMiseANiveau = false
                }

                demande.reussir(connexion)
            })

            return demande
        },
        bases,
        ouvertures: () => ouvertures,
        connexions: () => [...connexions],
        perdreLesConnexions: (options) =>
            connexions.filter((connexion) => !connexion.fermee).forEach((connexion) => connexion.perdre(options)),
        enregistrements: (base, magasin) => bases.get(base)?.magasins.get(magasin)?.enregistrements ?? new Map(),
        auRepos: async () => {
            await Promise.all([...bases.values()].map((base) => base.file))
            await new Promise(uneTache)
        },
    }
}
