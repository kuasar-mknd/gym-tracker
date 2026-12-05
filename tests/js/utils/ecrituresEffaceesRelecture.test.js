import { afterEach, describe, expect, it, vi } from 'vitest'

import { noterLesEcrituresEffacees, reprendreLesEcrituresEffacees } from '@/Utils/ecrituresEffacees'

afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
})

describe('les écritures effacées, notées dans le stockage de l’appareil', () => {
    it('rend zéro quand le stockage refuse la lecture', () => {
        noterLesEcrituresEffacees(3)
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('stockage indisponible')
        })

        expect(reprendreLesEcrituresEffacees()).toBe(0)
    })
})
