<?php

declare(strict_types=1);

use App\Models\Exercise;
use App\Models\Set;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutLine;
use Inertia\Testing\AssertableInertia as Assert;

use function Pest\Laravel\actingAs;
use function Pest\Laravel\get;
use function PHPUnit\Framework\assertInstanceOf;

function statsVolumeEgalA(mixed $valeur, float $attendu, bool $arrondi = false): bool
{
    if (! is_numeric($valeur)) {
        return false;
    }

    return ($arrondi ? round((float) $valeur) : (float) $valeur) === $attendu;
}

test('authenticated user can view stats page', function (): void {
    $this->withoutExceptionHandling();
    $user = User::factory()->create();

    actingAs($user)
        ->get(route('stats.index'))
        ->assertOk()
        ->assertInertia(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
            ->component('Stats/Index')
            ->loadDeferredProps(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
                ->has('deferredData.performance.volumeTrend')
                ->has('deferredData.performance.muscleDistribution')
                ->has('deferredData.performance.monthlyComparison')
            )
            ->missing('exercises')
        );
});

test('stats page calculates volume trend correctly', function (): void {
    $user = User::factory()->create();

    // Create a workout 2 days ago
    $workout = Workout::factory()->create([
        'user_id' => $user->id,
        'started_at' => now()->subDays(2),
    ]);

    $exercise = Exercise::factory()->create();

    $line = WorkoutLine::factory()->create([
        'workout_id' => $workout->id,
        'exercise_id' => $exercise->id,
    ]);

    // Set 1: 100kg * 10 reps = 1000 volume
    Set::factory()->create([
        'workout_line_id' => $line->id,
        'weight' => 100,
        'reps' => 10,
    ]);

    // Set 2: 50kg * 10 reps = 500 volume
    Set::factory()->create([
        'workout_line_id' => $line->id,
        'weight' => 50,
        'reps' => 10,
    ]);

    // Total volume should be 1500

    actingAs($user)
        ->get(route('stats.index'))
        ->assertOk()
        ->assertInertia(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
            ->component('Stats/Index')
            ->loadDeferredProps(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
                ->where('deferredData.performance.volumeTrend.0.volume', 1500)
                ->where('deferredData.performance.volumeTrend.0.name', $workout->name)
            )
        );
});

test('stats page calculates muscle distribution correctly', function (): void {
    $user = User::factory()->create();

    $workout = Workout::factory()->create([
        'user_id' => $user->id,
        'started_at' => now(),
    ]);

    // Chest Exercise
    $chestExercise = Exercise::factory()->create(['category' => 'Pectoraux']);
    $chestLine = WorkoutLine::factory()->create([
        'workout_id' => $workout->id,
        'exercise_id' => $chestExercise->id,
    ]);
    Set::factory()->create([
        'workout_line_id' => $chestLine->id,
        'weight' => 100,
        'reps' => 10,
    ]); // 1000 volume

    // Back Exercise
    $backExercise = Exercise::factory()->create(['category' => 'Dos']);
    $backLine = WorkoutLine::factory()->create([
        'workout_id' => $workout->id,
        'exercise_id' => $backExercise->id,
    ]);
    Set::factory()->create([
        'workout_line_id' => $backLine->id,
        'weight' => 50,
        'reps' => 10,
    ]); // 500 volume

    actingAs($user)
        ->get(route('stats.index'))
        ->assertOk()
        ->assertInertia(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
            ->component('Stats/Index')
            ->loadDeferredProps(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
                ->has('deferredData.performance.muscleDistribution', 2)
                ->where('deferredData.performance.muscleDistribution', function (mixed $distribution): bool {
                    assertInstanceOf(\Illuminate\Support\Collection::class, $distribution);
                    $volumes = collect($distribution)->pluck('volume', 'category');

                    return statsVolumeEgalA($volumes->get('Pectoraux'), 1000.0)
                        && statsVolumeEgalA($volumes->get('Dos'), 500.0);
                })
            )
        );
});

test('stats page calculates monthly comparison correctly', function (): void {
    \Carbon\Carbon::setTestNow('2024-03-15 12:00:00');
    $user = User::factory()->create();

    // Current Month Workout (March)
    $currentWorkout = Workout::factory()->create([
        'user_id' => $user->id,
        'started_at' => now()->startOfMonth()->addDay(), // March 2nd
    ]);
    $currentLine = WorkoutLine::factory()->create(['workout_id' => $currentWorkout->id]);
    Set::factory()->create([
        'workout_line_id' => $currentLine->id,
        'weight' => 100,
        'reps' => 10,
    ]); // 1000 volume

    // Previous Month Workout (February)
    $prevWorkout = Workout::factory()->create([
        'user_id' => $user->id,
        'started_at' => now()->subMonth()->startOfMonth()->addDay(), // Feb 2nd
    ]);
    $prevLine = WorkoutLine::factory()->create(['workout_id' => $prevWorkout->id]);
    Set::factory()->create([
        'workout_line_id' => $prevLine->id,
        'weight' => 50,
        'reps' => 10,
    ]); // 500 volume

    // Difference: 1000 - 500 = 500.
    // Percentage: (500 / 500) * 100 = 100% increase.

    actingAs($user)
        ->get(route('stats.index'))
        ->assertOk()
        ->assertInertia(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
            ->component('Stats/Index')
            ->loadDeferredProps(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
                ->where('deferredData.performance.monthlyComparison.current_volume', fn (mixed $val): bool => statsVolumeEgalA($val, 1000.0, true))
                ->where('deferredData.performance.monthlyComparison.previous_volume', fn (mixed $val): bool => statsVolumeEgalA($val, 500.0, true))
                ->where('deferredData.performance.monthlyComparison.percentage', fn (mixed $val): bool => statsVolumeEgalA($val, 100.0, true))
            )
        );

    \Carbon\Carbon::setTestNow();
});

test('unauthenticated user cannot access stats', function (): void {
    get(route('stats.index'))
        ->assertRedirect(route('login'));
});

test('stats do not include other users data', function (): void {
    $user = User::factory()->create();
    $otherUser = User::factory()->create();

    // Other user's workout
    $workout = Workout::factory()->create([
        'user_id' => $otherUser->id,
        'started_at' => now(),
    ]);
    $line = WorkoutLine::factory()->create(['workout_id' => $workout->id]);
    Set::factory()->create([
        'workout_line_id' => $line->id,
        'weight' => 1000,
        'reps' => 10,
    ]);

    actingAs($user)
        ->get(route('stats.index'))
        ->assertOk()
        ->assertInertia(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
            ->component('Stats/Index')
            ->loadDeferredProps(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
                ->where('deferredData.performance.volumeTrend', []) // Should be empty for this user
            )
        );
});

test('stats page provides duration history', function (): void {
    $user = User::factory()->create();

    // Create a workout with duration
    $workout = Workout::factory()->faite()->create([
        'user_id' => $user->id,
        'started_at' => now()->subHours(2),
        'ended_at' => now()->subHour(), // 60 minutes duration
    ]);

    actingAs($user)
        ->get(route('stats.index'))
        ->assertOk()
        ->assertInertia(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
            ->component('Stats/Index')
            ->loadDeferredProps(fn (Assert $page): \Inertia\Testing\AssertableInertia => $page
                ->has('deferredData.performance.durationHistory')
                ->where('deferredData.performance.durationHistory.0.duration', 60)
                ->where('deferredData.performance.durationHistory.0.name', $workout->name)
            )
        );
});
