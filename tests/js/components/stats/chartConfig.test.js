import { describe, it, expect } from 'vitest'
import { fusionner, graduations } from '@/Components/Stats/chartConfig'

describe('graduations', () => {
    it('écrit les graduations en gras et en taille 10 par défaut', () => {
        expect(graduations().font).toMatchObject({ size: 10, weight: 'bold' })
    })

    it('écrit les graduations en graisse normale quand on retire le gras', () => {
        expect(graduations({ taille: 12, gras: false }).font).toMatchObject({ size: 12, weight: 'normal' })
    })
})

describe('fusionner', () => {
    it('fusionne les objets en profondeur et remplace le reste', () => {
        const base = { font: { size: 10, weight: 'bold' }, ticks: [1, 2] }

        expect(fusionner(base, { font: { size: 12 }, ticks: [3] })).toEqual({
            font: { size: 12, weight: 'bold' },
            ticks: [3],
        })
    })

    it('rend les réglages de base quand il n’y a rien à ajouter', () => {
        const base = { max: 10 }

        expect(fusionner(base, undefined)).toEqual({ max: 10 })
        expect(fusionner(base, null)).toEqual({ max: 10 })
    })

    it('pose un objet sans réglage de base en face tel quel, et ne touche pas à la base', () => {
        const base = { max: 10 }

        expect(fusionner(base, { grid: { color: 'red' } })).toEqual({ max: 10, grid: { color: 'red' } })
        expect(base).toEqual({ max: 10 })
        expect(fusionner(undefined, { grid: { color: 'red' } })).toEqual({ grid: { color: 'red' } })
    })
})
