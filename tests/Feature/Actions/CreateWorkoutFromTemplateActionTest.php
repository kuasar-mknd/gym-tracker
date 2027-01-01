<?php

declare(strict_types=1);

use App\Actions\CreateWorkoutFromTemplateAction;
use App\Models\Set;
use App\Models\User;
use App\Models\WorkoutLine;
use App\Models\WorkoutTemplate;
use App\Models\WorkoutTemplateLine;
use App\Models\WorkoutTemplateSet;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;

use function PHPUnit\Framework\assertNotNull;

it('horodate les lignes de la séance lancée, que insert() ne date pas', function (): void {
    Date::setTestNow('2026-12-06 12:00:00');
    $user = User::factory()->create();
    $template = WorkoutTemplate::factory()->create(['user_id' => $user->id]);
    WorkoutTemplateLine::factory()->create(['workout_template_id' => $template->id, 'order' => 1]);

    $workout = app(CreateWorkoutFromTemplateAction::class)->execute($user, $template);

    $ligne = WorkoutLine::query()->where('workout_id', $workout->id)->firstOrFail();

    expect($ligne->created_at?->toDateTimeString())->toBe('2026-12-06 12:00:00')
        ->and($ligne->updated_at?->toDateTimeString())->toBe('2026-12-06 12:00:00');
});

it('creates a workout from a template with lines and sets', function (): void {
    // Arrange
    $user = User::factory()->create();

    $template = WorkoutTemplate::factory()->create([
        'user_id' => $user->id,
        'name' => 'My Test Template',
    ]);

    $line1 = WorkoutTemplateLine::factory()->create([
        'workout_template_id' => $template->id,
        'order' => 1,
    ]);

    WorkoutTemplateSet::factory()->create([
        'workout_template_line_id' => $line1->id,
        'reps' => 10,
        'weight' => 50,
        'is_warmup' => true,
    ]);

    WorkoutTemplateSet::factory()->create([
        'workout_template_line_id' => $line1->id,
        'reps' => 8,
        'weight' => 60,
        'is_warmup' => false,
    ]);

    $line2 = WorkoutTemplateLine::factory()->create([
        'workout_template_id' => $template->id,
        'order' => 2,
    ]);

    WorkoutTemplateSet::factory()->create([
        'workout_template_line_id' => $line2->id,
        'reps' => 12,
        'weight' => 40,
        'is_warmup' => false,
    ]);

    // Act
    $action = app(CreateWorkoutFromTemplateAction::class);
    $workout = $action->execute($user, $template);

    // Assert
    expect($workout)->toBeInstanceOf(\App\Models\Workout::class)
        ->and($workout->user_id)->toBe($user->id)
        ->and($workout->name)->toBe('My Test Template')
        ->and($workout->started_at)->not->toBeNull();

    $this->assertDatabaseHas('workouts', [
        'id' => $workout->id,
        'user_id' => $user->id,
        'name' => 'My Test Template',
    ]);

    // Assert lines were created correctly
    $this->assertDatabaseCount('workout_lines', 2);

    // Assert sets were created correctly
    $this->assertDatabaseCount('sets', 3);

    // Reload workout with lines and sets to assert details
    $workout->load('workoutLines.sets');

    expect($workout->workoutLines)->toHaveCount(2);

    $createdLine1 = $workout->workoutLines->firstWhere('order', 1);
    assertNotNull($createdLine1, 'Aucune ligne d\'ordre 1 dans la seance creee.');
    expect($createdLine1->exercise_id)->toBe($line1->exercise_id)
        ->and($createdLine1->sets)->toHaveCount(2);

    $createdLine1Set1 = $createdLine1->sets->firstWhere('is_warmup', true);
    assertNotNull($createdLine1Set1, 'La serie d\'echauffement de la ligne 1 est absente.');
    expect($createdLine1Set1->reps)->toBe(10)
        ->and($createdLine1Set1->weight)->toBe(50.0);

    $createdLine1Set2 = $createdLine1->sets->firstWhere('is_warmup', false);
    assertNotNull($createdLine1Set2, 'La serie effective de la ligne 1 est absente.');
    expect($createdLine1Set2->reps)->toBe(8)
        ->and($createdLine1Set2->weight)->toBe(60.0);

    $createdLine2 = $workout->workoutLines->firstWhere('order', 2);
    assertNotNull($createdLine2, 'Aucune ligne d\'ordre 2 dans la seance creee.');
    expect($createdLine2->exercise_id)->toBe($line2->exercise_id)
        ->and($createdLine2->sets)->toHaveCount(1);

    $createdLine2Set1 = $createdLine2->sets->first();
    assertNotNull($createdLine2Set1, 'La ligne 2 n\'a recu aucune serie.');
    expect($createdLine2Set1->reps)->toBe(12)
        ->and($createdLine2Set1->weight)->toBe(40.0)
        ->and($createdLine2Set1->is_warmup)->toBeFalse();
});

/*
 * Ce qui suit ferme quatre mutants qui survivaient au test ci-dessus.
 *
 * Il verifiait le contenu recopie — exercices, repetitions, charges — mais rien
 * de ce qui l'accompagne :
 *
 *  - retirer `created_at` ou `updated_at` du tableau insere en masse laissait
 *    les series arriver sans horodatage. `Set::insert()` court-circuite les
 *    timestamps d'Eloquent : ces deux cles sont la seule chose qui les pose, et
 *    la colonne est nullable, donc rien ne protestait ;
 *  - retirer l'amorcage de la relation `user` sur la seance rendue laissait le
 *    controleur la recharger derriere.
 */

use Illuminate\Support\Carbon;

/**
 * Un modele a deux lignes, trois series en tout, et l'horloge arretee.
 *
 * Le 15 juin est loin de tout changement d'heure : un horodatage compare a la
 * seconde pres sur un jour qui en dure 23 ou 25 serait faux deux fois par an.
 *
 * @return array{0: User, 1: WorkoutTemplate}
 */
function modeleAHorlogeArretee(): array
{
    Carbon::setTestNow(Carbon::parse('2026-06-15 12:00:00'));

    $user = User::factory()->create();
    $template = WorkoutTemplate::factory()->create(['user_id' => $user->id]);

    $ligne1 = WorkoutTemplateLine::factory()->create([
        'workout_template_id' => $template->id,
        'order' => 1,
    ]);
    WorkoutTemplateSet::factory()->count(2)->create([
        'workout_template_line_id' => $ligne1->id,
        'reps' => 10,
        'weight' => 50,
    ]);

    $ligne2 = WorkoutTemplateLine::factory()->create([
        'workout_template_id' => $template->id,
        'order' => 2,
    ]);
    WorkoutTemplateSet::factory()->create([
        'workout_template_line_id' => $ligne2->id,
        'reps' => 8,
        'weight' => 60,
    ]);

    return [$user, $template];
}

it('horodate chaque serie recopiee, a la creation et a la modification', function (): void {
    [$user, $template] = modeleAHorlogeArretee();

    $workout = app(CreateWorkoutFromTemplateAction::class)->execute($user, $template);

    $series = \App\Models\Set::query()
        ->whereIn('workout_line_id', $workout->workoutLines()->pluck('id'))
        ->get();

    expect($series)->toHaveCount(3);

    // La date est ecrite en toutes lettres et non recalculee par `now()` : une
    // attente produite par la meme expression que le code testé ne teste rien.
    foreach ($series as $serie) {
        expect($serie->created_at)->not->toBeNull();
        expect($serie->created_at->toDateTimeString())->toBe('2026-06-15 12:00:00');
        expect($serie->updated_at)->not->toBeNull();
        expect($serie->updated_at->toDateTimeString())->toBe('2026-06-15 12:00:00');
    }
});

/*
 * `Set::insert()` ne pose aucun rang : sans le sien, chaque série recopiée
 * naîtrait à l'ordre 0, et la page de séance, qui trie par rang puis par
 * identifiant, ne tiendrait plus l'ordre du modèle que par hasard — ni après
 * le premier réordonnancement, qui part de ces rangs.
 */
it('donne à chaque série recopiée le rang qu’elle a dans son exercice de modèle', function (): void {
    $user = User::factory()->create();
    $template = WorkoutTemplate::factory()->create(['user_id' => $user->id]);
    $ligne = WorkoutTemplateLine::factory()->create(['workout_template_id' => $template->id, 'order' => 0]);

    // Le rang du modèle posé, et dans l'ordre de création : la fabrique en tire
    // un au hasard, et la relation, qui ne trie pas, suit alors l'index.
    foreach ([12, 10, 8] as $rang => $repetitions) {
        WorkoutTemplateSet::factory()->create(['workout_template_line_id' => $ligne->id, 'reps' => $repetitions, 'order' => $rang]);
    }

    $workout = app(CreateWorkoutFromTemplateAction::class)->execute($user, $template);

    $series = \App\Models\Set::query()
        ->whereIn('workout_line_id', $workout->workoutLines()->pluck('id'))
        ->orderBy('id')
        ->get();

    expect($series->pluck('order')->all())->toBe([0, 1, 2])
        ->and($series->pluck('reps')->all())->toBe([12, 10, 8]);
});

/*
 * Les séries d'un exercice du modèle se recopient dans l'ordre de leur rang
 * (#2049). La relation n'en demandait aucun : la base les rendait dans celui
 * qui l'arrangeait, aujourd'hui l'index `(workout_template_line_id, order)`
 * par accident de plan, comme les lignes avant `OrdreDesExercicesDuModeleTest`.
 * Le rang d'une série fait aussi sa clé d'idempotence au lancement
 * (`WorkoutTemplate::cleDUneSerieLancee()`) : il doit être le même à chaque
 * lecture. Le premier témoin porte donc sur la forme de la requête, que le
 * plan ne décide pas ; le second sur les séries recopiées, rangs à rebours des
 * identifiants.
 */
it('demande à la base les séries d’un exercice du modèle par rang, puis par identifiant', function (): void {
    $ligne = WorkoutTemplateLine::factory()->create();

    expect($ligne->workoutTemplateSets()->toSql())->toContain('order by `order` asc, `id` asc');
});

it('recopie les séries d’un exercice dans l’ordre de leur rang, pas de leur identifiant', function (): void {
    $user = User::factory()->create();
    $template = WorkoutTemplate::factory()->create(['user_id' => $user->id]);
    $ligne = WorkoutTemplateLine::factory()->create(['workout_template_id' => $template->id, 'order' => 0]);

    // Créées du dernier rang au premier : l'identifiant va à rebours du rang.
    foreach ([2 => 8, 1 => 10, 0 => 12] as $rang => $repetitions) {
        WorkoutTemplateSet::factory()->create(['workout_template_line_id' => $ligne->id, 'reps' => $repetitions, 'order' => $rang]);
    }

    $workout = app(CreateWorkoutFromTemplateAction::class)->execute($user, $template);

    $series = \App\Models\Set::query()
        ->whereIn('workout_line_id', $workout->workoutLines()->pluck('id'))
        ->orderBy('order')
        ->get();

    expect($series->pluck('reps')->all())->toBe([12, 10, 8])
        ->and($series->pluck('order')->all())->toBe([0, 1, 2]);
});

/*
 * Lancer un modèle ouvre une séance comme « Démarrer » : la fréquence et
 * l'historique des séances en cache doivent la compter. L'action ne vidait
 * pas ce cache, et la page Statistiques montrait l'ancien compte jusqu'à
 * l'expiration (#2049).
 */
it('vide le cache des statistiques des séances quand il lance un modèle', function (): void {
    [$user, $template] = modeleAHorlogeArretee();
    // Les clés portent la version des statistiques du compte : vider, c'est
    // la faire monter, et la clé relue après ne trouve plus l'entrée.
    $suffixes = ['weekly_volume', 'duration_history.20'];

    foreach ($suffixes as $suffixe) {
        \Illuminate\Support\Facades\Cache::put(\App\Services\Stats\ClesDeStats::seances($user, $suffixe), ['périmé'], 600);
    }

    app(CreateWorkoutFromTemplateAction::class)->execute($user, $template);

    foreach ($suffixes as $suffixe) {
        expect(\Illuminate\Support\Facades\Cache::has(\App\Services\Stats\ClesDeStats::seances($user, $suffixe)))->toBeFalse("`{$suffixe}` est resté en cache.");
    }
});

/*
 * Un seul instant pour le début de la séance et les horodatages des séries :
 * l'action lisait l'horloge deux fois, et la séance lancée quand minuit
 * passait commençait la veille, ses séries datées du lendemain. Un début
 * venu de l'appareil (#2049) date aussi les séries qu'il recopie.
 */
it('date les séries recopiées de l’instant où la séance commence', function (int $lectures): void {
    $user = User::factory()->create();
    $template = WorkoutTemplate::factory()->create(['user_id' => $user->id]);
    $ligne = WorkoutTemplateLine::factory()->create(['workout_template_id' => $template->id, 'order' => 0]);
    WorkoutTemplateSet::factory()->create(['workout_template_line_id' => $ligne->id, 'order' => 0]);
    $action = app(CreateWorkoutFromTemplateAction::class);
    \Tests\Support\HorlogeQuiPasseMinuit::apres($lectures, '2026-09-30 23:59:59.999999', '2026-10-01 00:00:00.000001');

    $workout = $action->execute($user, $template);
    $serie = \App\Models\Set::query()->whereIn('workout_line_id', $workout->workoutLines()->pluck('id'))->sole();

    expect($serie->created_at?->toDateString())->toBe($workout->refresh()->started_at->toDateString());
})->with([1, 2]);

it('date la séance et ses séries de l’instant que l’appareil a donné', function (): void {
    [$user, $template] = modeleAHorlogeArretee();

    $workout = app(CreateWorkoutFromTemplateAction::class)->execute($user, $template, Carbon::parse('2026-06-15 10:30:00'));

    $series = \App\Models\Set::query()->whereIn('workout_line_id', $workout->workoutLines()->pluck('id'))->get();

    expect($workout->refresh()->started_at->toDateTimeString())->toBe('2026-06-15 10:30:00')
        ->and($series->map(fn (\App\Models\Set $serie): ?string => $serie->created_at?->toDateTimeString())->unique()->values()->all())
        ->toBe(['2026-06-15 10:30:00']);
});

/*
 * Chaque ligne et chaque série recopiées portent la clé que leur rang dans le
 * modèle dérive : un lancement parti sans réponse, que la file rejoue écriture
 * par écriture, les retrouve au lieu de les doubler (#2049). La séance porte
 * la clé du démarrage.
 */
it('pose sur la séance, ses lignes et ses séries les clés du lancement', function (): void {
    [$user, $template] = modeleAHorlogeArretee();
    $template->load('workoutTemplateLines');
    [$premiere, $seconde] = $template->workoutTemplateLines->all();

    $workout = app(CreateWorkoutFromTemplateAction::class)->execute($user, $template, null, 'cle-du-demarrage');
    $lignes = $workout->workoutLines()->with('sets')->get();

    expect($workout->refresh()->idempotency_key)->toBe('cle-du-demarrage')
        ->and($lignes->pluck('idempotency_key')->all())->toBe([
            "modele-ligne:0:{$premiere->exercise_id}",
            "modele-ligne:1:{$seconde->exercise_id}",
        ])
        ->and($lignes->map(fn (\App\Models\WorkoutLine $ligne): array => $ligne->sets->sortBy('order')->pluck('idempotency_key')->values()->all())->all())
        ->toBe([
            ['modele-serie:0:0', 'modele-serie:0:1'],
            ['modele-serie:1:0'],
        ]);
});

it('ramène des répétitions lues en texte à un entier', function (): void {
    $serie = new WorkoutTemplateSet(['reps' => '8', 'weight' => '42.50', 'is_warmup' => false]);
    $ligne = new WorkoutTemplateLine(['exercise_id' => 7, 'order' => 0]);
    $ligne->setRelation('workoutTemplateSets', collect([$serie]));
    $modele = new WorkoutTemplate();
    $modele->setRelation('workoutTemplateLines', collect([$ligne]));

    $lancement = CreateWorkoutFromTemplateAction::lignesDuLancement($modele);

    expect($lancement[0]['series'][0]['reps'])->toBe(8)
        ->and($lancement[0]['series'][0]['weight'])->toBe(42.5);
});

/*
 * Un modèle de six exercices de quatre séries coûtait six relectures de la
 * séance, une par ligne, et six écritures de ligne (#2323). La séance, les
 * lignes et les séries tiennent en trois écritures, et la séance n'est jamais
 * relue.
 */
it('lance un modèle sans relire la séance et en trois écritures', function (): void {
    $user = User::factory()->create();
    $template = WorkoutTemplate::factory()->create(['user_id' => $user->id]);

    foreach (range(0, 5) as $rang) {
        $ligne = WorkoutTemplateLine::factory()->create(['workout_template_id' => $template->id, 'order' => $rang]);
        WorkoutTemplateSet::factory()->count(4)->create(['workout_template_line_id' => $ligne->id]);
    }

    DB::flushQueryLog();
    DB::enableQueryLog();
    $workout = app(CreateWorkoutFromTemplateAction::class)->execute($user, $template);
    $requetes = array_map(fn (array $entree): string => mb_strtolower((string) $entree['query']), DB::getQueryLog());
    DB::disableQueryLog();

    $relectures = array_filter($requetes, fn (string $requete): bool => str_starts_with($requete, 'select * from `workouts`'));
    $ecritures = array_filter($requetes, fn (string $requete): bool => preg_match('/^(insert|update|delete)\b/', $requete) === 1);

    expect($relectures)->toBeEmpty(implode("\n", $requetes))
        ->and($ecritures)->toHaveCount(3, implode("\n", $ecritures))
        ->and($workout->workoutLines()->count())->toBe(6)
        ->and(Set::query()->where('user_id', $user->id)->count())->toBe(24);
});

it('recopie sur chaque ligne lancée le propriétaire, le début de la séance et le rang du modèle', function (): void {
    $user = User::factory()->create();
    $template = WorkoutTemplate::factory()->create(['user_id' => $user->id]);

    foreach ([5, 2, 9] as $rang) {
        WorkoutTemplateLine::factory()->create(['workout_template_id' => $template->id, 'order' => $rang]);
    }

    $debut = Date::parse('2026-03-29 02:30:00', config()->string('app.timezone'));
    $workout = app(CreateWorkoutFromTemplateAction::class)->execute($user, $template, $debut);
    $lignes = $workout->workoutLines()->get();

    expect($lignes->pluck('order')->all())->toBe([2, 5, 9])
        ->and($lignes->every(fn (WorkoutLine $ligne): bool => $ligne->user_id === $user->id))->toBeTrue()
        ->and($lignes->every(fn (WorkoutLine $ligne): bool => $ligne->getRawOriginal('workout_started_at') === $workout->debutALHeureMurale()))->toBeTrue();
});
