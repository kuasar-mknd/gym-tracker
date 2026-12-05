<?php

declare(strict_types=1);

use App\Actions\Workouts\CreateSetAction;
use App\Actions\Workouts\CreateWorkoutLineAction;
use App\Models\Exercise;
use App\Models\Set;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutLine;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;

it('rend la serie du gagnant quand deux rejeux de la meme cle se croisent', function (): void {
    $user = User::factory()->create();
    $ligne = WorkoutLine::factory()->create(['workout_id' => Workout::factory()->create(['user_id' => $user->id])->id]);

    $gagnant = null;
    Set::creating(function (Set $serie) use (&$gagnant): void {
        if ($gagnant !== null) {
            return;
        }

        $gagnant = Set::withoutEvents(fn (): Set => Set::factory()->create([
            'workout_line_id' => $serie->workout_line_id,
            'idempotency_key' => $serie->idempotency_key,
        ]));
    });

    $rendue = app(CreateSetAction::class)->execute(
        $user,
        $ligne,
        ['weight' => 50, 'reps' => 5, 'idempotency_key' => 'cle-croisee'],
        dejaCherchee: true,
    );

    expect($gagnant)->toBeInstanceOf(Set::class)
        ->and($rendue->id)->toBe($gagnant?->id)
        ->and(Set::where('workout_line_id', $ligne->id)->count())->toBe(1);
});

it('releve le refus de l index quand le gagnant d une serie a disparu entre-temps', function (): void {
    $user = User::factory()->create();
    $ligne = WorkoutLine::factory()->create(['workout_id' => Workout::factory()->create(['user_id' => $user->id])->id]);

    Set::creating(function (Set $serie): void {
        Set::withoutEvents(fn (): Set => Set::factory()->create([
            'workout_line_id' => $serie->workout_line_id,
            'idempotency_key' => $serie->idempotency_key,
        ]));
        DB::beforeExecuting(function (string $requete): void {
            if (str_starts_with($requete, 'select') && str_contains($requete, 'idempotency_key')) {
                DB::table('sets')->where('idempotency_key', 'cle-perdue')->delete();
            }
        });
    });

    expect(fn () => app(CreateSetAction::class)->execute(
        $user,
        $ligne,
        ['weight' => 50, 'reps' => 5, 'idempotency_key' => 'cle-perdue'],
        dejaCherchee: true,
    ))->toThrow(UniqueConstraintViolationException::class);
});

it('rend la ligne du gagnant quand deux rejeux de la meme cle se croisent', function (): void {
    $workout = Workout::factory()->create();
    $exercise = Exercise::factory()->create();

    $gagnante = null;
    WorkoutLine::creating(function (WorkoutLine $ligne) use (&$gagnante): void {
        if ($gagnante !== null) {
            return;
        }

        $gagnante = WorkoutLine::withoutEvents(fn (): WorkoutLine => WorkoutLine::factory()->create([
            'workout_id' => $ligne->workout_id,
            'exercise_id' => $ligne->exercise_id,
            'idempotency_key' => $ligne->idempotency_key,
        ]));
    });

    $rendue = app(CreateWorkoutLineAction::class)->execute($workout, [
        'exercise_id' => $exercise->id,
        'idempotency_key' => 'cle-croisee',
    ]);

    expect($gagnante)->toBeInstanceOf(WorkoutLine::class)
        ->and($rendue->id)->toBe($gagnante?->id)
        ->and(WorkoutLine::where('workout_id', $workout->id)->count())->toBe(1);
});

it('releve le refus de l index quand le gagnant d une ligne a disparu entre-temps', function (): void {
    $workout = Workout::factory()->create();
    $exercise = Exercise::factory()->create();

    WorkoutLine::creating(function (WorkoutLine $ligne): void {
        WorkoutLine::withoutEvents(fn (): WorkoutLine => WorkoutLine::factory()->create([
            'workout_id' => $ligne->workout_id,
            'exercise_id' => $ligne->exercise_id,
            'idempotency_key' => $ligne->idempotency_key,
        ]));
        DB::beforeExecuting(function (string $requete): void {
            if (str_starts_with($requete, 'select') && str_contains($requete, 'idempotency_key')) {
                DB::table('workout_lines')->where('idempotency_key', 'cle-perdue')->delete();
            }
        });
    });

    expect(fn () => app(CreateWorkoutLineAction::class)->execute($workout, [
        'exercise_id' => $exercise->id,
        'idempotency_key' => 'cle-perdue',
    ]))->toThrow(UniqueConstraintViolationException::class);
});
