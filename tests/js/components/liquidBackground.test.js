import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import LiquidBackground from '@/Components/UI/LiquidBackground.vue'

const lueursDe = (props = {}) => mount(LiquidBackground, { props }).get('div').element.children

describe('LiquidBackground', () => {
    it('pose les deux lueurs de la charte par défaut', () => {
        const lueurs = lueursDe()

        expect(lueurs).toHaveLength(2)
        expect(lueurs[0].className).toBe('liquid-bg-1')
        expect(lueurs[1].className).toBe('liquid-bg-2')
    })

    it.each(['violet-bleu', 'subtle'])('dessine deux lueurs en dégradé pour la variante %s', (variant) => {
        const lueurs = [...lueursDe({ variant })]

        expect(lueurs).toHaveLength(2)
        expect(lueurs.every((lueur) => lueur.getAttribute('style').includes('radial-gradient'))).toBe(true)
        expect(lueurs.some((lueur) => lueur.className.includes('liquid-bg'))).toBe(false)
    })

    it('ne pose aucune lueur pour une variante inconnue', () => {
        expect(lueursDe({ variant: 'inconnue' })).toHaveLength(0)
    })

    it('laisse passer les clics à ce qu’il recouvre', () => {
        expect(mount(LiquidBackground).get('div').classes()).toContain('pointer-events-none')
    })
})
