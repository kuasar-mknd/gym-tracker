<?php

declare(strict_types=1);

namespace App\Services\Diagnostic\Projections;

use App\Models\NavigationLente;
use App\Services\Diagnostic\FenetreDeDiagnostic;
use App\Services\Diagnostic\Vocabulaire;
use App\Support\AppareilDeLAgent;
use App\Support\PagesConnues;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use stdClass;

/**
 * Les navigations lentes, vues par le diagnostic.
 *
 * La liste les groupe par destination et par type : le nombre, la médiane et
 * le 95e centile de la durée, la même statistique pour chaque phase (sur les
 * seules lignes qui l'ont mesurée), le nombre de navigations pour chaque
 * drapeau (premier passage, worker qui contrôle la page, application
 * installée, séance en cours), et la répartition par réseau et par appareil.
 * Une destination est un composant que l'application connaît, un type, un
 * réseau et un appareil des listes fermées : ce qui n'y est pas devient
 * `null`, et le groupe se fait sur ces valeurs fermées : deux pages retirées
 * de l'application ne font qu'un groupe `null`. Les navigations d'un compte supprimé ou non vérifié ne sont pas
 * lues. Il n'y a pas de détail : rien ici n'est du texte libre, donc rien
 * sous `non_fiable`.
 */
final class ProjectionDesNavigationsLentes
{
    private const array PHASES = ['attente_du_worker', 'connexion', 'reponse_du_serveur', 'temps_du_serveur', 'avant_affichage', 'peinture'];

    private const array DRAPEAUX = ['premier_passage', 'worker_controle', 'installee', 'seance_en_cours'];

    /**
     * @return array{groupes: array<int, array<string, mixed>>, lignes_lues: int, echantillon: bool, tronque: bool}
     */
    public function liste(FenetreDeDiagnostic $fenetre): array
    {
        $lignes = $this->navigations($fenetre->depuis)->limit(LecturesBornees::LIGNES_AU_PLUS + 1)->get();
        $groupes = $this->regrouper(LecturesBornees::bornees($lignes));

        return [
            'groupes' => $groupes->take(LecturesBornees::GROUPES_AU_PLUS)->all(),
            ...LecturesBornees::bilan($lignes, $groupes),
        ];
    }

    /**
     * Les navigations des comptes vérifiés, de la plus récente à la plus
     * ancienne, par leurs seules colonnes nommées et sous la borne de temps
     * de la base : l'indication vit dans le `select`, posé avant le reste.
     */
    private function navigations(CarbonImmutable $depuis): Builder
    {
        $colonnes = array_map(static fn (string $colonne): string => 'n.'.$colonne, [
            'id', 'destination', 'type', 'duree_ms', 'reseau', 'appareil', 'created_at',
            ...array_map(static fn (string $phase): string => $phase.'_ms', self::PHASES),
            ...self::DRAPEAUX,
        ]);

        return LecturesBornees::requete(NavigationLente::query()->toBase()->from(new NavigationLente()->getTable(), 'n'), $colonnes)
            ->join('users as u', 'u.id', '=', 'n.user_id')
            ->whereNotNull('u.email_verified_at')
            ->where('n.created_at', '>=', $depuis)
            ->orderByDesc('n.id');
    }

    /**
     * @param  Collection<int, stdClass>  $lignes
     * @return Collection<int, array<string, mixed>>
     */
    private function regrouper(Collection $lignes): Collection
    {
        return new RegroupeLesOccurrences()(
            $lignes,
            static fn (stdClass $ligne): string => implode('|', [self::destination($ligne) ?? '', self::type($ligne) ?? '']),
            fn (stdClass $derniere, Collection $toutes): array => [
                'destination' => self::destination($derniere),
                'type' => self::type($derniere),
                'duree' => DistributionDesMesures::de($toutes, 'duree_ms'),
                'phases' => $this->phases($toutes),
                'drapeaux' => $this->drapeaux($toutes),
                'reseaux' => $this->repartition($toutes, 'reseau', static fn (mixed $valeur): ?string => Vocabulaire::parmi($valeur, NavigationLente::TYPES_DE_CONNEXION)),
                'appareils' => $this->repartition($toutes, 'appareil', AppareilDeLAgent::reconnaitre(...)),
            ],
        );
    }

    private static function destination(stdClass $ligne): ?string
    {
        return Vocabulaire::parmi($ligne->destination, PagesConnues::noms());
    }

    private static function type(stdClass $ligne): ?string
    {
        return Vocabulaire::parmi($ligne->type, NavigationLente::TYPES);
    }

    /**
     * @param  Collection<int, stdClass>  $lignes
     * @return array<string, array{mesures: int, mediane_ms: int|null, p95_ms: int|null}>
     */
    private function phases(Collection $lignes): array
    {
        return collect(self::PHASES)
            ->mapWithKeys(static fn (string $phase): array => [$phase => DistributionDesMesures::de($lignes, $phase.'_ms')])
            ->all();
    }

    /**
     * Pour chaque drapeau, le nombre de navigations où il était levé.
     *
     * @param  Collection<int, stdClass>  $lignes
     * @return array<string, int>
     */
    private function drapeaux(Collection $lignes): array
    {
        return collect(self::DRAPEAUX)
            ->mapWithKeys(static fn (string $drapeau): array => [$drapeau => $lignes->filter(static fn (stdClass $ligne): bool => (bool) $ligne->{$drapeau})->count()])
            ->all();
    }

    /**
     * Les valeurs d'une colonne, chacune passée par sa liste fermée, avec le
     * nombre de navigations ; les plus nombreuses d'abord.
     *
     * @param  Collection<int, stdClass>  $lignes
     * @param  callable(mixed): (string|null)  $fermer
     * @return array<int, array<string, int|string|null>>
     */
    private function repartition(Collection $lignes, string $colonne, callable $fermer): array
    {
        return $lignes
            ->countBy(static fn (stdClass $ligne): string => $fermer($ligne->{$colonne}) ?? '')
            ->sortDesc()
            ->map(static fn (int $nombre, string $valeur): array => [$colonne => $valeur === '' ? null : $valeur, 'nombre' => $nombre])
            ->values()
            ->all();
    }
}
