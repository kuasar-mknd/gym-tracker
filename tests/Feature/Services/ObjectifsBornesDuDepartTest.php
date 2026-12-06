<?php

declare(strict_types=1);

use App\Enums\GoalPeriod;
use App\Enums\GoalType;
use App\Models\BodyMeasurement;
use App\Models\Goal;
use App\Models\Set;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutLine;
use App\Services\GoalService;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/*
 * Les bornes du départ et de la date d'atteinte de `GoalService`, que les
 * tests existants traversaient sans les départager (#2547) : un départ de 1,
 * une valeur stockée de 1, une mesure de 0 ou de 1, la même semaine, et
 * l'écriture groupée du départ.
 */

/**
 * Un objectif de mensuration suivi sur une colonne des pesées.
 *
 * @param  array<string, mixed>  $champs
 */
function objectifBornesDeMensuration(User $compte, string $mensuration, array $champs): Goal
{
    return Goal::factory()->create([
        'user_id' => $compte->id,
        'type' => GoalType::Measurement,
        'measurement_type' => $mensuration,
        'exercise_id' => null,
        'completed_at' => null,
        ...$champs,
    ]);
}

afterEach(fn () => Carbon::setTestNow());

it('écrit en une seule instruction le départ de chaque objectif qui reçoit sa première mesure', function (): void {
    $compte = User::factory()->create();
    BodyMeasurement::factory()->create(['user_id' => $compte->id, 'weight' => 82, 'body_fat' => 21.5, 'measured_at' => now()->subDay()]);

    // Sans évènement : créés avec leur écouteur, les objectifs se recalculeraient
    // un par un, et rien ne resterait pour l'écriture groupée.
    [$poids, $graisse] = Goal::withoutEvents(fn (): array => [
        objectifBornesDeMensuration($compte, 'weight', ['start_value' => 0, 'current_value' => 0, 'target_value' => 75]),
        objectifBornesDeMensuration($compte, 'body_fat', ['start_value' => 0, 'current_value' => 0, 'target_value' => 15]),
    ]);

    expect($poids->refresh()->start_value)->toBe(0.0)
        ->and($graisse->refresh()->start_value)->toBe(0.0);

    $ecritures = 0;
    DB::listen(function (QueryExecuted $requete) use (&$ecritures): void {
        if (str_starts_with($requete->sql, 'update goals set')) {
            $ecritures++;
        }
    });

    app(GoalService::class)->syncGoals($compte);

    expect($ecritures)->toBe(1)
        ->and($poids->refresh()->start_value)->toBe(82.0)
        ->and($poids->current_value)->toBe(82.0)
        ->and($graisse->refresh()->start_value)->toBe(21.5)
        ->and($graisse->current_value)->toBe(21.5);
});

it('garde un départ de 1 : seul le départ à zéro prend la première mesure', function (): void {
    $compte = User::factory()->create();
    BodyMeasurement::factory()->create(['user_id' => $compte->id, 'weight' => 82, 'measured_at' => now()->subDay()]);
    $objectif = objectifBornesDeMensuration($compte, 'weight', ['start_value' => 1, 'current_value' => 0, 'target_value' => 100]);

    app(GoalService::class)->updateGoalProgress($objectif);

    expect($objectif->start_value)->toBe(1.0)
        ->and($objectif->current_value)->toBe(82.0);
});

it('ne reprend pas le départ d’un objectif déjà suivi à 1', function (): void {
    $compte = User::factory()->create();
    BodyMeasurement::factory()->create(['user_id' => $compte->id, 'weight' => 82, 'measured_at' => now()->subDay()]);
    $objectif = objectifBornesDeMensuration($compte, 'weight', ['start_value' => 0, 'current_value' => 1, 'target_value' => 75]);

    app(GoalService::class)->updateGoalProgress($objectif);

    expect($objectif->start_value)->toBe(0.0)
        ->and($objectif->current_value)->toBe(82.0);
});

it('ne pose le départ d’un objectif que sur une mesure positive', function (float $mesure, float $departAttendu): void {
    $compte = User::factory()->create();
    BodyMeasurement::factory()->create(['user_id' => $compte->id, 'weight' => 80, 'body_fat' => $mesure, 'measured_at' => now()->subDay()]);
    $objectif = objectifBornesDeMensuration($compte, 'body_fat', ['start_value' => 70, 'current_value' => 70, 'target_value' => 60]);

    app(GoalService::class)->partirDeLaDerniereMesure($objectif);

    expect($objectif->start_value)->toBe($departAttendu);
})->with([
    'une mesure de zéro n’est pas une mesure' => [0.0, 70.0],
    'une mesure de 1 est un départ' => [1.0, 1.0],
]);

it('garde la date d’atteinte d’un objectif hebdomadaire atteint plus tôt la même semaine', function (): void {
    // Le 11/11/2026 est un mercredi : la semaine commence le lundi 9.
    Carbon::setTestNow(Carbon::parse('2026-11-11 12:00:00'));
    $compte = User::factory()->create();
    $objectif = Goal::factory()->create([
        'user_id' => $compte->id,
        'type' => GoalType::Frequency,
        'period' => GoalPeriod::Week,
        'exercise_id' => null,
        'target_value' => 1,
        'start_value' => 0,
        'current_value' => 1,
        'completed_at' => Carbon::parse('2026-11-10 09:00:00'),
    ]);

    Workout::withoutEvents(function () use ($compte): void {
        $seance = Workout::factory()->create([
            'user_id' => $compte->id,
            'started_at' => Carbon::parse('2026-11-09 18:00:00'),
            'ended_at' => Carbon::parse('2026-11-09 19:00:00'),
        ]);

        Set::factory()->create([
            'workout_line_id' => WorkoutLine::factory()->create(['workout_id' => $seance->id])->id,
            'is_completed' => true,
        ]);
    });

    app(GoalService::class)->updateGoalProgress($objectif);

    expect($objectif->current_value)->toBe(1.0)
        ->and($objectif->completed_at?->equalTo(Carbon::parse('2026-11-10 09:00:00')))->toBeTrue();
});
