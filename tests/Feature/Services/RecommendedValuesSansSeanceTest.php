<?php

declare(strict_types=1);

use App\Models\Exercise;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutLine;
use App\Services\RecommendedValuesService;
use Illuminate\Database\Eloquent\Collection;

/*
 * Une ligne qu'on vient de fabriquer n'a pas encore de séance (#2547) : le lot
 * ne lit rien, même quand l'appelant passe la séance de la page. Sans la sortie
 * anticipée, la séance passée est comparée à l'identifiant 0 de la ligne et le
 * lot lève au lieu de rendre une liste vide.
 */
it('ne rend aucune valeur pour une ligne sans séance, même quand la séance de la page est passée', function (): void {
    $compte = User::factory()->create();
    $seance = Workout::factory()->create(['user_id' => $compte->id]);
    $ligne = WorkoutLine::factory()->make(['workout_id' => null, 'exercise_id' => Exercise::factory()->create()->id]);

    $valeurs = app(RecommendedValuesService::class)->batchRecommendedValues(new Collection([$ligne]), $compte->id, $seance);

    expect($valeurs)->toBe([]);
});
