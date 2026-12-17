<?php

declare(strict_types=1);

use App\Actions\Workouts\ReouvrirUneSeanceAction;
use App\Exceptions\UneSeanceEstDejaEnCours;
use App\Models\User;
use App\Models\Workout;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Carbon;

/*
 * « Reprendre » du bilan (#2434) : la réouverture relit la séance sous le
 * verrou du compte, et c'est là que son appartenance et son délai se jugent.
 */

/**
 * @param  array<string, mixed>  $attributs
 */
function seanceCloseDeReouverture(User $compte, string $finie, array $attributs = []): Workout
{
    $fin = Carbon::parse($finie);

    return Workout::factory()->create([
        'user_id' => $compte->id,
        'started_at' => $fin->copy()->subHour(),
        'ended_at' => $fin,
        ...$attributs,
    ]);
}

it('rouvre la séance que le compte vient de terminer', function (): void {
    Carbon::setTestNow(Carbon::parse('2026-12-06 12:00:00'));
    $compte = User::factory()->create();
    $seance = seanceCloseDeReouverture($compte, '2026-12-06 11:55:00');

    $rouverte = app(ReouvrirUneSeanceAction::class)->execute($compte, $seance->id);

    expect($rouverte->id)->toBe($seance->id)
        ->and($rouverte->ended_at)->toBeNull()
        ->and($seance->fresh()?->ended_at)->toBeNull();
});

it('juge le délai sur l instant que l appelant a lu, pas sur la pendule', function (): void {
    Carbon::setTestNow(Carbon::parse('2026-12-06 12:00:00'));
    $compte = User::factory()->create();
    $seance = seanceCloseDeReouverture($compte, '2026-12-06 09:00:00');

    $rouverte = app(ReouvrirUneSeanceAction::class)->execute($compte, $seance->id, Carbon::parse('2026-12-06 09:05:00'));

    expect($rouverte->ended_at)->toBeNull()
        ->and($seance->fresh()?->ended_at)->toBeNull();
});

it('refuse une séance close depuis plus longtemps que le délai', function (): void {
    Carbon::setTestNow(Carbon::parse('2026-12-06 12:00:00'));
    $compte = User::factory()->create();
    $seance = seanceCloseDeReouverture($compte, '2026-12-06 11:40:00');

    expect(fn () => app(ReouvrirUneSeanceAction::class)->execute($compte, $seance->id))
        ->toThrow(AuthorizationException::class)
        ->and($seance->fresh()?->ended_at)->not->toBeNull();
});

it('rend telle quelle une séance déjà ouverte du compte', function (): void {
    $compte = User::factory()->create();
    $seance = Workout::factory()->create(['user_id' => $compte->id, 'ended_at' => null]);

    $rendue = app(ReouvrirUneSeanceAction::class)->execute($compte, $seance->id);

    expect($rendue->id)->toBe($seance->id)
        ->and($rendue->ended_at)->toBeNull();
});

it('refuse la séance ouverte d un autre compte', function (): void {
    $compte = User::factory()->create();
    $autre = User::factory()->create();
    $seance = Workout::factory()->create(['user_id' => $autre->id, 'ended_at' => null]);

    expect(fn () => app(ReouvrirUneSeanceAction::class)->execute($compte, $seance->id))
        ->toThrow(AuthorizationException::class);
});

it('refuse la séance close d un autre compte, même terminée à l instant', function (): void {
    Carbon::setTestNow(Carbon::parse('2026-12-06 12:00:00'));
    $compte = User::factory()->create();
    $autre = User::factory()->create();
    $seance = seanceCloseDeReouverture($autre, '2026-12-06 11:59:00');

    expect(fn () => app(ReouvrirUneSeanceAction::class)->execute($compte, $seance->id))
        ->toThrow(AuthorizationException::class)
        ->and($seance->fresh()?->ended_at)->not->toBeNull();
});

it('refuse de rouvrir quand une autre séance du compte est en cours', function (): void {
    Carbon::setTestNow(Carbon::parse('2026-12-06 12:00:00'));
    $compte = User::factory()->create();
    $close = seanceCloseDeReouverture($compte, '2026-12-06 11:55:00');
    $enCours = Workout::factory()->create(['user_id' => $compte->id, 'ended_at' => null]);

    try {
        app(ReouvrirUneSeanceAction::class)->execute($compte, $close->id);
        $refus = null;
    } catch (UneSeanceEstDejaEnCours $e) {
        $refus = $e;
    }

    expect($refus)->not->toBeNull()
        ->and($refus?->seanceEnCours->id)->toBe($enCours->id)
        ->and($close->fresh()?->ended_at)->not->toBeNull();
});

it('refuse une séance absente', function (): void {
    $compte = User::factory()->create();

    expect(fn () => app(ReouvrirUneSeanceAction::class)->execute($compte, 999_999_999))
        ->toThrow(ModelNotFoundException::class);
});
