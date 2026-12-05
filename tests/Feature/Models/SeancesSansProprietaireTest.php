<?php

declare(strict_types=1);

use App\Models\Exercise;
use App\Models\Workout;
use App\Models\WorkoutLine;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

it('lit le debut d une seance a l heure murale quand l attribut n est pas du texte', function (): void {
    $seance = Workout::factory()->create(['started_at' => '2026-03-01 11:30:00']);
    $seance->setRawAttributes(['started_at' => Carbon::parse('2026-03-01 11:30:00', 'UTC')]);

    expect($seance->debutALHeureMurale())->toBeString()->toContain('2026-03-01');
});

it('supprime une seance dont le compte a deja disparu sans rien recalculer', function (): void {
    $seance = Workout::factory()->create();

    Schema::disableForeignKeyConstraints();
    DB::table('users')->where('id', $seance->user_id)->delete();
    Schema::enableForeignKeyConstraints();

    expect($seance->fresh()?->delete())->toBeTrue()
        ->and(Workout::query()->whereKey($seance->id)->exists())->toBeFalse();
});

it('ecrit une ligne dont la seance n existe plus sans en copier le proprietaire', function (): void {
    Schema::disableForeignKeyConstraints();
    $ligne = WorkoutLine::factory()->make(['workout_id' => 987654321, 'exercise_id' => Exercise::factory()->create()->id]);
    $ligne->save();
    Schema::enableForeignKeyConstraints();

    expect($ligne->exists)->toBeTrue()
        ->and($ligne->user_id)->toBeNull();
});
