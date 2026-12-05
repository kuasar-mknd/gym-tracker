<?php

declare(strict_types=1);

namespace App\Services\Stats;

use App\DTOs\Stats\Exercise1RMProgressPoint;
use App\DTOs\Stats\MuscleDistributionStat;
use App\Models\Set;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;

final class ExerciseStatsService
{
    /**
     * @return array<int, MuscleDistributionStat>
     */
    public function getMuscleDistribution(User $user, int $jours = 30): array
    {
        return Cache::remember(
            ClesDeStats::seances($user, "muscle_dist.{$jours}"),
            now()->addMinutes(30),
            fn (): array => $this->repartitionParCategorie($user, $jours),
        );
    }

    /**
     * Le meilleur 1RM estime de chaque seance de la fenetre, pour la courbe de
     * progression.
     *
     * Les series retenues sont celles qui peuvent etablir le record « 1RM
     * estime » (`PersonalRecordService`) : validees, hors echauffement, avec un
     * poids et des repetitions. Une repetition unique vaut son poids, comme
     * dans `CalculatesOneRepMax`. La courbe comptait toutes les series, cochees
     * ou non, et passait au-dessus du record affiche (#1956).
     *
     * Le calcul se fait en virgule flottante (`CAST(... AS DOUBLE)`, `30e0`),
     * comme `CalculatesOneRepMax` en PHP, puis s'arrondit ici au centieme comme
     * le record. En decimal, MySQL tombe juste sur une valeur a mi-chemin que
     * le flottant de PHP place un rien en dessous : 27,75 kg x 19 valent
     * 45,325, le record affiche 45,32 et la courbe disait 45,33. Les deux
     * calculs suivent ainsi exactement les memes operations.
     *
     * @return array<int, Exercise1RMProgressPoint>
     */
    public function getExercise1RMProgress(User $user, int $idExercice, int $jours = 90): array
    {
        return Cache::remember(
            ClesDeStats::seances($user, "1rm.{$idExercice}.{$jours}"),
            now()->addMinutes(30),
            fn (): array => Set::query()
                ->toBase()
                ->join('workout_lines', 'sets.workout_line_id', '=', 'workout_lines.id')
                ->where('workout_lines.user_id', $user->id)
                ->where('workout_lines.exercise_id', $idExercice)
                ->where('workout_lines.workout_started_at', '>=', now()->subDays($jours))
                ->where('sets.is_completed', true)
                ->where('sets.is_warmup', false)
                ->where('sets.weight', '>', 0)
                ->where('sets.reps', '>', 0)
                ->selectRaw('workout_lines.workout_started_at as started_at, MAX(CASE WHEN sets.reps <= 1 THEN CAST(sets.weight AS DOUBLE) ELSE CAST(sets.weight AS DOUBLE) * (1 + sets.reps / 30e0) END) as epley_1rm')
                ->groupBy('workout_lines.workout_started_at')
                ->orderBy('workout_lines.workout_started_at')
                ->get()
                ->map(function (\stdClass $set): Exercise1RMProgressPoint {
                    /*
                     * `workouts.started_at` est NOT NULL : `strtotime()` ne
                     * pouvait pas rendre false, et les deux replis sur « ?? »
                     * n'etaient jamais atteints — six mutants y survivaient.
                     *
                     * Ils meritaient d'autant moins de rester qu'ils produisaient
                     * une etiquette « ?? » sur la courbe plutot que d'echouer :
                     * un point de graphique nomme « ?? » n'aide personne, et
                     * n'arrivait de toute facon jamais.
                     *
                     * Quatrieme fois que ce motif est retire (#1459, #1474, #1493).
                     */
                    /*
                     * `toBase()` court-circuite Eloquent : `get()` rend des
                     * `stdClass` dont chaque propriete est `mixed`, et le cast
                     * portait donc sur `mixed` (#1482). Dire le type de la
                     * colonne vaut mieux que caster ce qu'on ne connait pas —
                     * MySQL rend un `timestamp` en chaine, et aucun cast de
                     * modele ne s'applique hors d'Eloquent.
                     */
                    /** @var string $demarreLe */
                    $demarreLe = $set->started_at;

                    $jour = CarbonImmutable::parse($demarreLe);

                    /** @var float $epley1rm */
                    $epley1rm = $set->epley_1rm;

                    return new Exercise1RMProgressPoint(
                        $jour->format('d/m'),
                        $jour->format('Y-m-d'),
                        round($epley1rm, 2),
                    );
                })
                ->all()
        );
    }

    /**
     * Le volume de la fenetre, reparti par categorie d'exercice.
     *
     * `exercises` ne figure PAS dans l'agregation. Joint et groupe par
     * `exercises.category`, MySQL attaquait par le catalogue — son index
     * `(user_id, category, name)` rendait le groupe deja trie, ce qu'il prefere
     * a tout le reste — puis tirait toutes les lignes de chaque exercice, tous
     * utilisateurs confondus. La borne de trente jours ne s'appliquait qu'a la
     * fin, ligne par ligne : elle etait decorative, 179 lectures d'index a 40
     * seances contre 581 a 200 pour une fenetre qui en contient trente dans les
     * deux cas.
     *
     * Agregees par `exercise_id`, les lignes sont lues par `(user_id,
     * workout_started_at)` et rien ne detourne le plan. Les categories sont
     * relues a part, par clef primaire, sur les seuls exercices rencontres.
     *
     * Seules les series validees comptent, comme dans le volume de la seance
     * (`Workout::recalculerLeVolume()`) : chaque serie nait decochee, et une
     * seance lancee depuis un modele puis abandonnee gonflait la repartition
     * de tout ce qu'elle prevoyait (#1956). Les echauffements valides restent,
     * puisque le volume de la seance les compte aussi.
     *
     * @return array<int, MuscleDistributionStat>
     */
    private function repartitionParCategorie(User $user, int $jours): array
    {
        $parExercice = Set::query()
            ->toBase()
            ->join('workout_lines', 'sets.workout_line_id', '=', 'workout_lines.id')
            ->where('workout_lines.user_id', $user->id)
            ->where('workout_lines.workout_started_at', '>=', now()->subDays($jours))
            ->where('sets.is_completed', true)
            ->selectRaw('workout_lines.exercise_id, SUM(sets.weight * sets.reps) as volume')
            ->groupBy('workout_lines.exercise_id')
            ->get();

        /** @var \Illuminate\Support\Collection<int, string|null> $categories */
        $categories = \Illuminate\Support\Facades\DB::table('exercises')
            ->whereIn('id', $parExercice->pluck('exercise_id')->all())
            ->pluck('category', 'id');

        /** @var array<string, float> $volumes Les catégories sont celles de `ExerciseCategory`, jamais numériques. */
        $volumes = [];

        foreach ($parExercice as $workoutLine) {
            /** @var int $exerciceId */
            $exerciceId = $workoutLine->exercise_id;
            $categorie = $categories[$exerciceId] ?? null;
            $cle = is_string($categorie) ? $categorie : 'Unknown';

            // `SUM()` rend NULL quand tout le groupe l'est : `sets.weight` et
            // `sets.reps` sont nullables.
            $volumes[$cle] = ($volumes[$cle] ?? 0.0) + (is_numeric($workoutLine->volume) ? $workoutLine->volume : 0.0);
        }

        return array_map(
            fn (string $categorie, float $volume): MuscleDistributionStat => new MuscleDistributionStat($categorie, $volume),
            array_keys($volumes),
            $volumes,
        );
    }
}
