import { describe, expect, it } from 'vitest'

import { recordsDeLaSeance } from '@/Utils/recordsDeLaSeance'

const serie = (poids, surcharge = {}) => ({ weight: poids, is_completed: true, personal_record: true, ...surcharge })

describe('les records de la séance', () => {
    it('garde le plus lourd de chaque exercice, du plus lourd au plus léger, cinq au plus', () => {
        const seance = {
            workout_lines: [
                { exercise: { name: 'Squat' }, sets: [serie(100), serie(120)] },
                { exercise: { name: 'Développé couché' }, sets: [serie(80), serie(60)] },
                { exercise: { name: 'Soulevé de terre' }, sets: [serie(140)] },
                { exercise: { name: 'Rowing' }, sets: [serie(70)] },
                { exercise: { name: 'Tractions' }, sets: [serie(20)] },
                { exercise: { name: 'Curl' }, sets: [serie(15)] },
            ],
        }

        expect(recordsDeLaSeance(seance)).toEqual([
            { exercice: 'Soulevé de terre', valeur: 140 },
            { exercice: 'Squat', valeur: 120 },
            { exercice: 'Développé couché', valeur: 80 },
            { exercice: 'Rowing', valeur: 70 },
            { exercice: 'Tractions', valeur: 20 },
        ])
    })

    it('ignore la série non validée, sans record ou sans charge, et la ligne sans séries ni nom', () => {
        const seance = {
            workout_lines: [
                { exercise: { name: 'Squat' } },
                { sets: [serie(90)] },
                {
                    exercise: { name: 'Rowing' },
                    sets: [serie(50, { is_completed: false }), serie(50, { personal_record: false }), serie(0)],
                },
            ],
        }

        expect(recordsDeLaSeance(seance)).toEqual([])
        expect(recordsDeLaSeance(null)).toEqual([])
    })
})
