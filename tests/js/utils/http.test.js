import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { http, ErreurHttp, ErreurReseau, ErreurHorsOrigine } from '@/Utils/http'
import { noterQueLeServeurNeRepondPas, noterQueLeServeurRepond, useEtatDuReseau } from '@/composables/useEtatDuReseau'

const reponse = (corps, { status = 200, type = 'application/json', entetes = {} } = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': type, ...entetes }),
    json: () => Promise.resolve(corps),
    text: () => Promise.resolve(String(corps)),
})

beforeEach(() => {
    document.head.innerHTML = '<meta name="csrf-token" content="jeton-de-test">'
    globalThis.fetch = vi.fn()
})

afterEach(() => {
    document.head.innerHTML = ''
    vi.restoreAllMocks()
})

const dernierAppel = () => globalThis.fetch.mock.calls.at(-1)

describe('http', () => {
    it('rend le corps et le statut', async () => {
        globalThis.fetch.mockResolvedValue(reponse({ data: { id: 3 } }))

        await expect(http.get('/api/v1/sets')).resolves.toEqual({ data: { data: { id: 3 } }, status: 200 })
    })

    it('porte le jeton CSRF et se dit appelé en XHR', async () => {
        globalThis.fetch.mockResolvedValue(reponse(null, { status: 204 }))

        await http.post('/push-subscriptions', { endpoint: 'https://exemple.test' })

        const [url, options] = dernierAppel()

        expect(url).toBe('/push-subscriptions')
        expect(options.method).toBe('POST')
        expect(options.credentials).toBe('same-origin')
        expect(options.headers['X-CSRF-TOKEN']).toBe('jeton-de-test')
        expect(options.headers['X-Requested-With']).toBe('XMLHttpRequest')
        expect(JSON.parse(options.body)).toEqual({ endpoint: 'https://exemple.test' })
    })

    it('n’envoie pas de corps quand il n’y en a pas', async () => {
        globalThis.fetch.mockResolvedValue(reponse({}))

        await http.delete('/api/v1/sets/4')

        expect(dernierAppel()[1].body).toBeUndefined()
        expect(dernierAppel()[1].headers['Content-Type']).toBeUndefined()
    })

    /**
     * `classifySyncError` lit `response.status` pour trancher entre une écriture
     * refusée pour toujours et une panne passagère : la forme de l'erreur fait
     * partie du contrat, pas seulement son message.
     */
    it('lève une erreur qui porte le statut du serveur', async () => {
        globalThis.fetch.mockResolvedValue(reponse({ message: 'refusé' }, { status: 422 }))

        await expect(http.post('/api/v1/sets', {})).rejects.toMatchObject({
            response: { status: 422, data: { message: 'refusé' } },
        })
        await expect(http.post('/api/v1/sets', {})).rejects.toBeInstanceOf(ErreurHttp)
    })

    /**
     * La file hors ligne lit `Retry-After` pour savoir quand réessayer un 429
     * (#1963). Depuis le départ d'axios, l'erreur ne portait plus d'en-têtes :
     * la lecture tombait toujours sur sa valeur par défaut.
     */
    it('garde les en-têtes de la réponse sur l’erreur', async () => {
        globalThis.fetch.mockResolvedValue(reponse({}, { status: 429, entetes: { 'Retry-After': '30' } }))

        const erreur = await http.post('/api/v1/sets', {}).catch((e) => e)

        expect(erreur.response.headers['retry-after']).toBe('30')
    })

    it('distingue le serveur qui n’a jamais répondu', async () => {
        globalThis.fetch.mockRejectedValue(new TypeError('Failed to fetch'))

        const erreur = await http.get('/api/v1/sets').catch((e) => e)

        expect(erreur).toBeInstanceOf(ErreurReseau)
        expect(erreur.code).toBe('ERR_NETWORK')
        expect(erreur.request).toBeTruthy()
        expect(erreur.response).toBeUndefined()
    })

    it('rend null sur un 204, sans essayer de lire du JSON', async () => {
        globalThis.fetch.mockResolvedValue(reponse(undefined, { status: 204, type: '' }))

        await expect(http.delete('/api/v1/sets/4')).resolves.toEqual({ data: null, status: 204 })
    })

    it('accepte une réponse qui n’est pas du JSON', async () => {
        globalThis.fetch.mockResolvedValue(reponse('bonjour', { type: 'text/plain' }))

        await expect(http.get('/quelque-chose')).resolves.toEqual({ data: 'bonjour', status: 200 })
    })

    it('rend null quand le corps annoncé en JSON ou en texte ne se lit pas', async () => {
        globalThis.fetch.mockResolvedValueOnce({
            ...reponse(null),
            json: () => Promise.reject(new Error('JSON tronqué')),
        })
        globalThis.fetch.mockResolvedValueOnce({
            ...reponse(null, { type: 'text/plain' }),
            text: () => Promise.reject(new Error('corps coupé')),
        })

        await expect(http.get('/json')).resolves.toEqual({ data: null, status: 200 })
        await expect(http.get('/texte')).resolves.toEqual({ data: null, status: 200 })
    })

    it('lit comme du texte une réponse qui ne dit pas son type', async () => {
        globalThis.fetch.mockResolvedValue({
            ok: true,
            status: 200,
            headers: new Headers(),
            text: () => Promise.resolve('sans type'),
        })

        await expect(http.get('/sans-type')).resolves.toEqual({ data: 'sans type', status: 200 })
    })

    it('envoie en PATCH, PUT et DELETE, avec le corps des deux premiers', async () => {
        globalThis.fetch.mockResolvedValue(reponse(null, { status: 204 }))

        await http.patch('/api/v1/sets/4', { reps: 6 })
        expect(dernierAppel()[1].method).toBe('PATCH')
        expect(JSON.parse(dernierAppel()[1].body)).toEqual({ reps: 6 })

        await http.put('/api/v1/sets/4', { reps: 8 })
        expect(dernierAppel()[1].method).toBe('PUT')
        expect(JSON.parse(dernierAppel()[1].body)).toEqual({ reps: 8 })

        await http.delete('/api/v1/sets/4')
        expect(dernierAppel()[1].method).toBe('DELETE')
    })

    it('marche sans jeton CSRF dans la page', async () => {
        document.head.innerHTML = ''
        globalThis.fetch.mockResolvedValue(reponse({}))

        await http.get('/api/v1/sets')

        expect(dernierAppel()[1].headers['X-CSRF-TOKEN']).toBeUndefined()
    })
})

/*
 * Chaque requête dit si le serveur répond (#2048) : « Recharger », les réglages
 * de la séance et « Modèle » s'en servent pour ne pas partir dans le vide.
 */
describe('http et l’état du réseau', () => {
    const joignable = () => useEtatDuReseau().joignable.value

    afterEach(() => {
        vi.useRealTimers()
        noterQueLeServeurRepond()
    })

    it('rend le serveur joignable à la première réponse réussie, rejeu de la file compris', async () => {
        noterQueLeServeurNeRepondPas()
        globalThis.fetch.mockResolvedValue(reponse({}))

        await http.post('/api/v1/sets', { reps: 8 })

        expect(joignable()).toBe(true)
    })

    it('ne le rend pas joignable sur une réponse en erreur', async () => {
        noterQueLeServeurNeRepondPas()
        globalThis.fetch.mockResolvedValue(reponse({ message: 'refusé' }, { status: 401 }))

        await http.get('/api/v1/sets').catch(() => {})

        expect(joignable()).toBe(false)
    })

    it('en doute quand la requête n’a aucune réponse', async () => {
        globalThis.fetch.mockRejectedValue(new TypeError('Failed to fetch'))

        await http.get('/api/v1/sets').catch(() => {})

        expect(joignable()).toBe(false)
    })

    it('en doute quand la réponse n’arrive pas à temps', async () => {
        vi.useFakeTimers()
        globalThis.fetch.mockImplementation(
            (_url, { signal }) =>
                new Promise((_, rejeter) => signal.addEventListener('abort', () => rejeter(new Error('abandonnée')))),
        )

        const requete = http.get('/api/v1/sets', { timeout: 15000 }).catch(() => {})
        await vi.advanceTimersByTimeAsync(15000)
        await requete

        expect(joignable()).toBe(false)
    })

    it('n’en dit rien quand l’appelant abandonne sa requête', async () => {
        const arret = new AbortController()
        globalThis.fetch.mockImplementation(
            (_url, { signal }) =>
                new Promise((_, rejeter) => signal.addEventListener('abort', () => rejeter(new Error('abandonnée')))),
        )

        const requete = http.get('/api/v1/sets', { signal: arret.signal }).catch(() => {})
        arret.abort()
        await requete

        expect(joignable()).toBe(true)
    })
})

describe('http hors de l’origine de la page', () => {
    it.each([
        'https://evil.example',
        '//evil.example',
        '/\\evil.example',
        'user:pass@evil.example',
        'https://autre.example/api/v1/sets',
    ])('n’envoie rien, jeton CSRF compris, à %s', async (url) => {
        await expect(http({ method: 'post', url, data: {} })).rejects.toBeInstanceOf(ErreurHorsOrigine)

        expect(globalThis.fetch).not.toHaveBeenCalled()
    })

    it('refuse une adresse que l’URL ne sait pas lire', async () => {
        await expect(http({ method: 'post', url: 'http://[::1', data: {} })).rejects.toBeInstanceOf(ErreurHorsOrigine)

        expect(globalThis.fetch).not.toHaveBeenCalled()
    })

    it('lit « 127.0.0.1:9 » comme un chemin de sa propre origine', async () => {
        globalThis.fetch.mockResolvedValue(reponse(null, { status: 204 }))

        await http({ method: 'post', url: '127.0.0.1:9', data: {} })

        expect(new URL(dernierAppel()[0], window.location.href).origin).toBe(window.location.origin)
    })

    it('envoie à une adresse absolue de sa propre origine', async () => {
        globalThis.fetch.mockResolvedValue(reponse(null, { status: 204 }))

        await http({ method: 'post', url: `${window.location.origin}/api/v1/sets`, data: {} })

        expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    })
})
