import { describe, expect, it } from 'vitest'

import { jetonTransparent } from '@/Utils/couleurs'

const poser = (nom, valeur) => document.documentElement.style.setProperty(`--color-${nom}`, valeur)

describe('jetonTransparent', () => {
    it('rend « transparent » pour un jeton que la feuille ne définit pas', () => {
        expect(jetonTransparent('jeton-jamais-defini', 0.4)).toBe('transparent')
    })

    it('calcule les canaux d’un hexadécimal court, long ou d’un rgb()', () => {
        poser('essai-court', '#f80')
        poser('essai-long', '#ff8800')
        poser('essai-rgb', 'rgb(10, 20.6, 30)')
        poser('essai-rgba', 'rgba(1 2 3 / 0.5)')

        expect(jetonTransparent('essai-court', 0.5)).toBe('rgba(255, 136, 0, 0.5)')
        expect(jetonTransparent('essai-long', 0.25)).toBe('rgba(255, 136, 0, 0.25)')
        expect(jetonTransparent('essai-rgb', 0.1)).toBe('rgba(10, 21, 30, 0.1)')
        expect(jetonTransparent('essai-rgba', 0.9)).toBe('rgba(1, 2, 3, 0.9)')
    })

    it('rend telle quelle une couleur dont il ne sait pas lire les canaux', () => {
        poser('essai-couleur', 'color(srgb 1 0 0)')

        expect(jetonTransparent('essai-couleur', 0.5)).toBe('color(srgb 1 0 0)')
    })
})
