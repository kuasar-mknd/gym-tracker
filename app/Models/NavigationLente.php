<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\MassPrunable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Une navigation que la page a jugée lente, rapportée par la page elle-même :
 * le journal que le propriétaire lit au panneau au lieu de mesurer sur
 * l'appareil.
 *
 * Aucun texte libre : les pages sont des composants que l'application
 * connaît (`PagesConnues`), les phases des durées entières, l'appareil la
 * famille du navigateur et du système lue de l'en-tête de la requête
 * (`AppareilDeLAgent`). Elle part à trente jours (`prunable()`), ou avec le
 * compte qui l'a rapportée (clé en cascade).
 *
 * @property int $id
 * @property int $user_id
 * @property string $type
 * @property string $destination
 * @property string|null $origine
 * @property int $duree_ms
 * @property int|null $attente_du_worker_ms
 * @property int|null $connexion_ms
 * @property int|null $reponse_du_serveur_ms
 * @property int|null $temps_du_serveur_ms
 * @property int|null $avant_affichage_ms
 * @property int|null $peinture_ms
 * @property int $fichiers
 * @property int|null $fichiers_ms
 * @property bool $premier_passage
 * @property bool $seance_en_cours
 * @property bool $worker_controle
 * @property bool $installee
 * @property string|null $reseau
 * @property string|null $appareil
 * @property \Illuminate\Support\Carbon $created_at
 */
final class NavigationLente extends Model
{
    use MassPrunable;

    public const null UPDATED_AT = null;

    /** Une visite d'Inertia, ou le chargement du document. */
    public const array TYPES = ['visite', 'document'];

    public const array TYPES_DE_CONNEXION = ['slow-2g', '2g', '3g', '4g'];

    /** Sous cette durée, une navigation n'est pas lente : la page ne rapporte rien, la route refuse. */
    public const int SEUIL_EN_MS = 1_000;

    /** Une heure : au-delà, la mesure est celle d'un onglet endormi, pas d'une navigation. */
    public const int DUREE_MAX_EN_MS = 3_600_000;

    /** Le limiteur de la route de collecte (`AppServiceProvider::plafonnerLaCollecteDesNavigationsLentes()`). */
    public const string LIMITEUR = 'navigations-lentes';

    /** Dix, autant que la page en envoie au plus (`rapporteurDeNavigationsLentes.js`). */
    public const int RAPPORTS_PAR_MINUTE = 10;

    public const int RAPPORTS_PAR_JOUR = 100;

    public const int RAPPORTS_PAR_ADRESSE_PAR_MINUTE = 30;

    public const int RAPPORTS_PAR_ADRESSE_PAR_JOUR = 300;

    public const int RAPPORTS_GLOBAUX_PAR_JOUR = 10_000;

    #[\Override]
    protected $table = 'navigations_lentes';

    #[\Override]
    protected $fillable = [
        'user_id', 'type', 'destination', 'origine', 'duree_ms', 'attente_du_worker_ms', 'connexion_ms',
        'reponse_du_serveur_ms', 'temps_du_serveur_ms', 'avant_affichage_ms', 'peinture_ms', 'fichiers', 'fichiers_ms',
        'premier_passage', 'seance_en_cours', 'worker_controle', 'installee', 'reseau', 'appareil',
    ];

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /**
     * Trente jours suffisent à comprendre une lenteur.
     *
     * @return Builder<static>
     */
    public function prunable(): Builder
    {
        return self::query()->where('created_at', '<=', now()->subDays(30));
    }

    /** @return array<string, string> */
    protected function casts(): array
    {
        return [
            'premier_passage' => 'boolean',
            'seance_en_cours' => 'boolean',
            'worker_controle' => 'boolean',
            'installee' => 'boolean',
        ];
    }
}
