import { afterEach, describe, expect, it, vi } from 'vitest'

import { ADRESSE_DE_LA_SONDE, sonderLeServeur } from '@/Utils/sondeDuServeur'

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('sonderLeServeur', () => {
    it('interroge l’adresse de la sonde avec le fetch du navigateur quand on ne lui en donne pas', async () => {
        const fetchSimule = vi.fn().mockResolvedValue({ ok: true })
        vi.stubGlobal('fetch', fetchSimule)

        await expect(sonderLeServeur()).resolves.toBe(true)

        expect(fetchSimule).toHaveBeenCalledWith(
            ADRESSE_DE_LA_SONDE,
            expect.objectContaining({ method: 'GET', credentials: 'omit', redirect: 'error' }),
        )
    })
})
