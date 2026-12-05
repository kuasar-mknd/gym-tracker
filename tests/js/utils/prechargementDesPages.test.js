import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DELAI_AVANT_LE_PRECHARGEMENT_MS, PAGES_DES_ONGLETS, precharger } from '@/Utils/prechargementDesPages'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const avancer = async (ms) => {
    await vi.advanceTimersByTimeAsync(ms)
}

describe('precharger', () => {
    it('ne charge rien avant le délai, puis une page à la fois dans l’ordre', async () => {
        const charger = vi.fn(() => Promise.resolve())
        precharger({ charger, fenetre: window })

        await avancer(DELAI_AVANT_LE_PRECHARGEMENT_MS - 1)
        expect(charger).not.toHaveBeenCalled()

        await avancer(10_000)
        expect(charger.mock.calls.map(([nom]) => nom)).toEqual(PAGES_DES_ONGLETS)
    })

    it('continue après une page qui échoue', async () => {
        const charger = vi.fn((nom) =>
            nom === 'Workouts/Index' ? Promise.reject(new Error('réseau')) : Promise.resolve(),
        )
        precharger({ charger, fenetre: window })

        await avancer(10_000)

        expect(charger).toHaveBeenCalledTimes(PAGES_DES_ONGLETS.length)
    })

    it('s’arrête sur demande', async () => {
        const charger = vi.fn(() => Promise.resolve())
        const arreter = precharger({ charger, fenetre: window })

        for (let i = 0; i < 200 && charger.mock.calls.length === 0; i++) {
            await avancer(50)
        }
        expect(charger).toHaveBeenCalledTimes(1)

        arreter()
        await avancer(10_000)
        expect(charger).toHaveBeenCalledTimes(1)
    })

    it('ne charge rien quand on l’arrête pendant que la page attend d’être au repos', async () => {
        const enAttente = []
        vi.stubGlobal('requestIdleCallback', (tache) => enAttente.push(tache))
        const charger = vi.fn(() => Promise.resolve())
        const arreter = precharger({ charger, fenetre: window })

        await avancer(DELAI_AVANT_LE_PRECHARGEMENT_MS)
        expect(enAttente).toHaveLength(1)

        arreter()
        enAttente[0]()
        await avancer(10_000)

        expect(charger).not.toHaveBeenCalled()
        vi.unstubAllGlobals()
    })

    it.each([
        ['hors ligne', { onLine: false }],
        ['en économie de données', { onLine: true, connection: { saveData: true } }],
    ])('ne charge rien %s', async (_cas, navigateur) => {
        const charger = vi.fn(() => Promise.resolve())
        const arreter = precharger({ charger, fenetre: { navigator: navigateur, setTimeout, clearTimeout } })

        await avancer(10_000)
        expect(arreter()).toBeUndefined()

        expect(charger).not.toHaveBeenCalled()
    })
})
