<?php

declare(strict_types=1);

use App\Models\Exercise;
use App\Models\PersonalRecord;
use App\Models\Set;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutLine;
use App\Notifications\PersonalRecordAchieved;
use App\Services\PersonalRecordService;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Notifications\SendQueuedNotifications;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Queue;

/*
 * Ce que `PersonalRecordService` rend aux annonces et aux reconstructions, et
 * que les tests existants lisaient sans le départager (#2547) : le record
 * annoncé après une réécriture groupée, les types retenus d'une série, les
 * types qu'une reconstruction doit reprendre, et ce que le repli sur une
 * violation d'unicité annonce.
 */

/**
 * Un compte qui veut les annonces de record, un exercice et une ligne de
 * séance.
 *
 * @return array{0: User, 1: Exercise, 2: WorkoutLine}
 */
function recordsAnnoncesScene(): array
{
    $user = User::factory()->create();
    $user->notificationPreferences()->create(['type' => 'personal_record', 'is_enabled' => true]);

    $exercice = Exercise::factory()->create(['user_id' => $user->id, 'type' => 'strength']);
    $seance = Workout::factory()->create(['user_id' => $user->id, 'started_at' => now()->subHour()]);
    $ligne = WorkoutLine::factory()->create(['workout_id' => $seance->id, 'exercise_id' => $exercice->id]);

    return [$user->refresh(), $exercice, $ligne];
}

/**
 * Une série faite de cette ligne ; par les modèles, ses évènements établissent
 * ses records.
 */
function recordsAnnoncesSerie(WorkoutLine $ligne, float $poids, int $repetitions): Set
{
    return Set::factory()->create([
        'workout_line_id' => $ligne->id,
        'weight' => $poids,
        'reps' => $repetitions,
        'is_warmup' => false,
        'is_completed' => true,
    ]);
}

/**
 * Les annonces mises en file pour cette série, par type : leur nombre et la
 * valeur d'avant qu'elles retiennent. La file n'en juge pas encore
 * (`PersonalRecordAchieved::shouldSend()` se pose au départ de l'avis) : on lit
 * ce que le service a décidé d'annoncer.
 *
 * @return array<string, array{nombre: int, avant: float|null}>
 */
function recordsAnnoncesDeLaSerie(User $user, Set $serie): array
{
    $propriete = new ReflectionProperty(PersonalRecordAchieved::class, 'valeurDAvant');
    $parType = [];

    $annonces = collect(Queue::pushed(SendQueuedNotifications::class))
        ->map(fn (mixed $travail): mixed => $travail instanceof SendQueuedNotifications ? $travail->notification : null)
        ->unique(fn (mixed $annonce): mixed => $annonce instanceof PersonalRecordAchieved ? $annonce->id : null);

    foreach ($annonces as $annonce) {
        if (! $annonce instanceof PersonalRecordAchieved || $annonce->personalRecord->set_id !== $serie->id) {
            continue;
        }

        $valeur = $propriete->getValue($annonce);
        $type = $annonce->personalRecord->type->value;
        $parType[$type] = ['nombre' => ($parType[$type]['nombre'] ?? 0) + 1, 'avant' => is_numeric($valeur) ? (float) $valeur : null];
    }

    ksort($parType);

    return $parType;
}

/**
 * Exécute ce bloc dès que la synchronisation a lu les records de l'exercice,
 * avant qu'elle n'écrive : une écriture concurrente que le verrou n'a pas
 * retenue.
 */
function recordsAnnoncesPendantLaLecture(Closure $ecriture): Closure
{
    $faite = false;

    DB::listen(function (QueryExecuted $requete) use (&$faite, $ecriture): void {
        if ($faite || ! str_starts_with($requete->sql, 'select * from `personal_records`')) {
            return;
        }

        $faite = true;
        $ecriture();
    });

    // Dit si l'écriture concurrente a eu lieu : sans elle, le test ne passe
    // pas par le repli.
    return function () use (&$faite): bool {
        return $faite;
    };
}

/**
 * Plante le record de ce type, tenu par cette série.
 */
function recordsAnnoncesPlanter(User $user, Exercise $exercice, Set $serie, string $type, float $valeur, float $secondaire): void
{
    DB::table('personal_records')->insert([
        'user_id' => $user->id,
        'exercise_id' => $exercice->id,
        'type' => $type,
        'value' => $valeur,
        'secondary_value' => $secondaire,
        'workout_id' => $serie->workoutLine->workout_id,
        'set_id' => $serie->id,
        'achieved_at' => now(),
        'created_at' => now(),
        'updated_at' => now(),
    ]);
}

afterEach(fn () => Carbon::setTestNow());

it('annonce le record réécrit en place tel que la base le porte, propre et daté de la reconstruction', function (): void {
    Notification::fake();
    Carbon::setTestNow(Carbon::parse('2026-12-01 10:00:00'));
    [$user, $exercice, $ligne] = recordsAnnoncesScene();
    recordsAnnoncesSerie($ligne, 100, 5);
    $meilleure = Set::factory()->createQuietly(['workout_line_id' => $ligne->id, 'weight' => 110, 'reps' => 5, 'is_warmup' => false, 'is_completed' => true]);

    Carbon::setTestNow(Carbon::parse('2026-12-01 11:00:00'));
    app(PersonalRecordService::class)->recompute($user, $exercice->id);

    $annonces = Notification::sent($user, PersonalRecordAchieved::class)
        ->filter(fn (mixed $annonce): bool => $annonce instanceof PersonalRecordAchieved && $annonce->personalRecord->set_id === $meilleure->id);

    expect($annonces)->toHaveCount(3);

    foreach ($annonces as $annonce) {
        expect($annonce->personalRecord->isDirty())->toBeFalse()
            ->and($annonce->personalRecord->updated_at?->toDateTimeString())->toBe('2026-12-01 11:00:00')
            ->and($annonce->personalRecord->updated_at?->toDateTimeString())->toBe(
                PersonalRecord::query()->findOrFail($annonce->personalRecord->id)->updated_at?->toDateTimeString()
            );
    }
});

it('ne retient des types d’une série que les textes, dans l’ordre et sans trou', function (): void {
    $serie = new Set();
    $serie->setAttribute('records_detenus', ['max_weight', 3, null, 'max_1rm']);

    expect(app(PersonalRecordService::class)->typesRetenus($serie))->toBe(['max_weight', 'max_1rm'])
        ->and(app(PersonalRecordService::class)->typesRetenus(new Set()))->toBeNull();
});

it('reconstruit les types qu’on lui donne, même quand leur record désigne encore une série qui existe', function (): void {
    [$user, $exercice, $ligne] = recordsAnnoncesScene();
    $serie = recordsAnnoncesSerie($ligne, 100, 5);

    // Deux records faux, qui désignent tous deux une série qui existe encore.
    DB::table('personal_records')->where('user_id', $user->id)->where('type', 'max_weight')->update(['value' => 500]);
    DB::table('personal_records')->where('user_id', $user->id)->where('type', 'max_1rm')->update(['value' => 999]);

    app(PersonalRecordService::class)->refreshFor($serie, $user, ['max_weight']);

    $valeurs = PersonalRecord::query()->where('user_id', $user->id)->get()->mapWithKeys(fn (PersonalRecord $record): array => [$record->type->value => (float) $record->value])->all();
    ksort($valeurs);

    // Le type donné est reconstruit ; l'autre, que personne n'a demandé, reste tel quel.
    expect($valeurs)->toBe(['max_1rm' => 999.0, 'max_volume_set' => 500.0, 'max_weight' => 100.0]);
});

it('annonce, après une violation d’unicité, ce que la série détient maintenant et ne détenait pas, ou à moindre valeur', function (): void {
    [$user, $exercice, $ligne] = recordsAnnoncesScene();
    $serie = recordsAnnoncesSerie($ligne, 100, 5);

    // Le record de 1RM disparaît, et la série passe à six répétitions sans
    // évènement : 100 kg (inchangé), 120 de 1RM, 600 de volume.
    DB::table('personal_records')->where('user_id', $user->id)->where('type', 'max_1rm')->delete();
    DB::table('sets')->where('id', $serie->id)->update(['reps' => 6]);
    $planteeFaite = recordsAnnoncesPendantLaLecture(fn () => recordsAnnoncesPlanter($user, $exercice, $serie, 'max_1rm', 120, 100));

    Queue::fake();
    app(PersonalRecordService::class)->synchroniserLesRecordsDeLaSerie($serie, $user);

    // Le poids maximum est resté à 100 kg : rien à annoncer. Le 1RM n'existait
    // pas avant, le volume valait 500.
    expect($planteeFaite())->toBeTrue()
        ->and(recordsAnnoncesDeLaSerie($user, $serie))->toBe([
            'max_1rm' => ['nombre' => 1, 'avant' => null],
            'max_volume_set' => ['nombre' => 1, 'avant' => 500.0],
        ]);
});

it('annonce, après une violation d’unicité, le record qu’une autre série tenait, même plus bas que sa valeur d’avant', function (): void {
    [$user, $exercice, $ligne] = recordsAnnoncesScene();
    $tenante = recordsAnnoncesSerie($ligne, 100, 5);
    $serie = Set::factory()->createQuietly(['workout_line_id' => $ligne->id, 'weight' => 90, 'reps' => 6, 'is_warmup' => false, 'is_completed' => true]);

    DB::table('personal_records')->where('user_id', $user->id)->where('type', 'max_1rm')->delete();

    // Entre la lecture et l'écriture, la série qui tenait les records tombe à
    // 50 kg, et un record de 1RM apparaît : la reconstruction donne la série à
    // 90 kg le poids maximum, au-dessous des 100 kg que celle-ci y avait écrits.
    $planteeFaite = recordsAnnoncesPendantLaLecture(function () use ($user, $exercice, $tenante, $serie): void {
        DB::table('sets')->where('id', $tenante->id)->update(['weight' => 50]);
        recordsAnnoncesPlanter($user, $exercice, $serie, 'max_1rm', 108, 90);
    });

    Queue::fake();
    app(PersonalRecordService::class)->synchroniserLesRecordsDeLaSerie($serie, $user);

    expect($planteeFaite())->toBeTrue()
        ->and(recordsAnnoncesDeLaSerie($user, $serie))->toBe([
            'max_1rm' => ['nombre' => 1, 'avant' => null],
            'max_volume_set' => ['nombre' => 1, 'avant' => 500.0],
            'max_weight' => ['nombre' => 1, 'avant' => 100.0],
        ]);
});
