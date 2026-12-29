<?php

declare(strict_types=1);

use App\Models\ExceptionEnregistree;
use App\Models\NavigationLente;
use App\Models\User;
use App\Support\PagesConnues;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;

/*
 * Le point de collecte des navigations lentes (`navigations-lentes.store`)
 * se plafonne lui-même, sans compter sur la page : un limiteur par compte,
 * par adresse et pour toute l'application, au-delà duquel la réponse reste
 * 204 sans rien écrire. Il n'accepte qu'un vocabulaire fermé (les pages de
 * l'application, un type, un type de connexion), des nombres entiers et des
 * booléens, une durée d'au moins `SEUIL_EN_MS` : le reste est refusé (422)
 * sans rien écrire. Il ne garde ni l'adresse IP ni l'en-tête `User-Agent` :
 * de celui-ci, la famille du navigateur et du système.
 */

beforeEach(function (): void {
    Carbon::setTestNow('2026-12-04 10:00:00');
});

/**
 * Un rapport comme la page l'envoie.
 *
 * @param  array<mixed>  $remplacements
 * @return array<mixed>
 */
function navigationLenteRapport(array $remplacements = []): array
{
    return [
        'type' => 'visite',
        'destination' => 'Stats/Index',
        'origine' => 'Workouts/Index',
        'duree_ms' => 2660,
        'attente_du_worker_ms' => 40,
        'connexion_ms' => null,
        'reponse_du_serveur_ms' => 61,
        'temps_du_serveur_ms' => 55,
        'avant_affichage_ms' => 2400,
        'peinture_ms' => 180,
        'fichiers' => 3,
        'fichiers_ms' => 2200,
        'premier_passage' => true,
        'seance_en_cours' => false,
        'worker_controle' => true,
        'installee' => true,
        'reseau' => '4g',
        ...$remplacements,
    ];
}

function navigationsLentesGardees(User $compte): int
{
    return NavigationLente::query()->where('user_id', $compte->id)->count();
}

it('garde le rapport d’un compte connecté et répond 204', function (): void {
    $compte = User::factory()->create();

    $this->actingAs($compte)
        ->postJson(route('navigations-lentes.store'), navigationLenteRapport(), [
            'User-Agent' => 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
        ])
        ->assertNoContent();

    $ligne = NavigationLente::query()->sole();

    expect($ligne->user_id)->toBe($compte->id)
        ->and($ligne->type)->toBe('visite')
        ->and($ligne->destination)->toBe('Stats/Index')
        ->and($ligne->origine)->toBe('Workouts/Index')
        ->and($ligne->duree_ms)->toBe(2660)
        ->and($ligne->attente_du_worker_ms)->toBe(40)
        ->and($ligne->connexion_ms)->toBeNull()
        ->and($ligne->reponse_du_serveur_ms)->toBe(61)
        ->and($ligne->temps_du_serveur_ms)->toBe(55)
        ->and($ligne->avant_affichage_ms)->toBe(2400)
        ->and($ligne->peinture_ms)->toBe(180)
        ->and($ligne->fichiers_ms)->toBe(2200)
        ->and($ligne->fichiers)->toBe(3)
        ->and($ligne->premier_passage)->toBeTrue()
        ->and($ligne->seance_en_cours)->toBeFalse()
        ->and($ligne->installee)->toBeTrue()
        ->and($ligne->worker_controle)->toBeTrue()
        ->and($ligne->reseau)->toBe('4g')
        ->and($ligne->appareil)->toBe('Safari · iOS');
});

it('ne garde ni l’adresse IP, ni l’en-tête User-Agent, ni l’identifiant du compte autrement que par sa clé', function (): void {
    $agent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Version/26.1 Mobile/15E148 Safari/604.1';

    $this->actingAs(User::factory()->create())
        ->withServerVariables(['REMOTE_ADDR' => '203.0.113.77'])
        ->postJson(route('navigations-lentes.store'), navigationLenteRapport(), ['User-Agent' => $agent])
        ->assertNoContent();

    $ecrit = json_encode(NavigationLente::query()->sole()->getAttributes(), JSON_THROW_ON_ERROR);

    expect($ecrit)->not()->toContain('203.0.113.77')
        ->not()->toContain('605.1.15')
        ->not()->toContain('26_1')
        ->and(collect(Schema::getColumnListing('navigations_lentes'))->diff([
            'id', 'user_id', 'type', 'destination', 'origine', 'duree_ms', 'attente_du_worker_ms', 'connexion_ms',
            'reponse_du_serveur_ms', 'temps_du_serveur_ms', 'avant_affichage_ms', 'peinture_ms', 'fichiers', 'fichiers_ms',
            'premier_passage', 'seance_en_cours', 'worker_controle', 'installee', 'reseau', 'appareil', 'created_at',
        ])->all())->toBe([]);
});

it('ne prend pas l’appareil du corps de la requête', function (): void {
    $compte = User::factory()->create();
    $autreCompte = User::factory()->create();

    $this->actingAs($compte)
        ->postJson(route('navigations-lentes.store'), [...navigationLenteRapport(), 'appareil' => 'Pirate', 'user_id' => $autreCompte->id, 'created_at' => '2020-01-01'])
        ->assertNoContent();

    $ligne = NavigationLente::query()->sole();

    expect($ligne->appareil)->not->toBe('Pirate')
        ->and($ligne->user_id)->toBe($compte->id)
        ->and($ligne->created_at->toDateString())->toBe('2026-12-04');
});

it('garde le rapport d’un Safari sans type de connexion ni aucune phase mesurée, et répond 204', function (): void {
    $compte = User::factory()->create();
    $charge = [
        'type' => 'visite',
        'destination' => 'Stats/Index',
        'origine' => 'Workouts/Index',
        'duree_ms' => 2660,
        'attente_du_worker_ms' => null,
        'connexion_ms' => null,
        'reponse_du_serveur_ms' => null,
        'temps_du_serveur_ms' => null,
        'avant_affichage_ms' => null,
        'peinture_ms' => 120,
        'fichiers' => 0,
        'fichiers_ms' => null,
        'premier_passage' => true,
        'seance_en_cours' => false,
        'worker_controle' => true,
        'installee' => true,
    ];

    $this->actingAs($compte)
        ->postJson(route('navigations-lentes.store'), $charge, [
            'User-Agent' => 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
        ])
        ->assertNoContent();

    $ligne = NavigationLente::query()->sole();

    expect($ligne->reseau)->toBeNull()
        ->and($ligne->attente_du_worker_ms)->toBeNull()
        ->and($ligne->reponse_du_serveur_ms)->toBeNull()
        ->and($ligne->avant_affichage_ms)->toBeNull()
        ->and($ligne->fichiers_ms)->toBeNull()
        ->and($ligne->peinture_ms)->toBe(120)
        ->and($ligne->appareil)->toBe('Safari · iOS');
});

it('accepte une page d’origine absente et la durée du seuil', function (): void {
    $compte = User::factory()->create();

    $this->actingAs($compte)
        ->postJson(route('navigations-lentes.store'), navigationLenteRapport(['origine' => null, 'type' => 'document', 'duree_ms' => NavigationLente::SEUIL_EN_MS]))
        ->assertNoContent();

    expect(navigationsLentesGardees($compte))->toBe(1);
});

it('refuse l’invité sans rien écrire', function (): void {
    $this->postJson(route('navigations-lentes.store'), navigationLenteRapport())->assertUnauthorized();

    expect(NavigationLente::query()->count())->toBe(0);
});

it('refuse ce que la page n’envoie pas, sans rien écrire, exception comprise', function (array $remplacements): void {
    $compte = User::factory()->create();

    $this->actingAs($compte)
        ->postJson(route('navigations-lentes.store'), navigationLenteRapport($remplacements))
        ->assertUnprocessable();

    expect(navigationsLentesGardees($compte))->toBe(0)
        ->and(ExceptionEnregistree::query()->count())->toBe(0);
})->with([
    'durée sous le seuil' => [['duree_ms' => NavigationLente::SEUIL_EN_MS - 1]],
    'durée d’un onglet endormi' => [['duree_ms' => NavigationLente::DUREE_MAX_EN_MS + 1]],
    'durée en texte' => [['duree_ms' => '2660']],
    'durée en flottant' => [['duree_ms' => 2660.5]],
    'durée absente' => [['duree_ms' => null]],
    'phase négative' => [['connexion_ms' => -1]],
    'phase hors plage' => [['reponse_du_serveur_ms' => 4_294_967_296]],
    'page en tableau' => [['destination' => ['Stats/Index']]],
    'origine en tableau' => [['origine' => ['Stats/Index']]],
    'type en tableau' => [['type' => ['visite']]],
    'réseau en tableau' => [['reseau' => ['4g']]],
    'peinture négative' => [['peinture_ms' => -1]],
    'peinture en texte' => [['peinture_ms' => '12']],
    'phase en texte' => [['avant_affichage_ms' => '12']],
    'fichiers hors plage' => [['fichiers' => 65_536]],
    'page inconnue' => [['destination' => 'Pirate/Index']],
    'page qui est une adresse' => [['destination' => '/workouts/12?semaine=3']],
    'page avec traversée' => [['destination' => '../../.env']],
    'origine inconnue' => [['origine' => 'Pirate/Index']],
    'type inconnu' => [['type' => 'autre']],
    'connexion hors vocabulaire' => [['reseau' => 'wifi']],
    'booléen en texte' => [['premier_passage' => '1']],
    'booléen en entier' => [['installee' => 1]],
    'séance en cours en texte' => [['seance_en_cours' => '0']],
    'worker en texte' => [['worker_controle' => '1']],
    'application installée en texte' => [['installee' => 'true']],
    'fichiers négatifs' => [['fichiers' => -1]],
    'booléen absent' => [['seance_en_cours' => null]],
]);

it('refuse un rapport auquel manque un champ obligatoire, sans rien écrire', function (string $champ): void {
    $compte = User::factory()->create();
    $charge = navigationLenteRapport();
    unset($charge[$champ]);

    $this->actingAs($compte)->postJson(route('navigations-lentes.store'), $charge)->assertUnprocessable();

    expect(navigationsLentesGardees($compte))->toBe(0);
})->with(['type', 'destination', 'duree_ms', 'fichiers', 'premier_passage', 'seance_en_cours', 'worker_controle', 'installee']);

it('garde un rapport dont les champs facultatifs sont nuls', function (): void {
    $compte = User::factory()->create();
    $nuls = navigationLenteRapport(['origine' => null, 'reseau' => null]);

    $this->actingAs($compte)->postJson(route('navigations-lentes.store'), $nuls)->assertNoContent();

    expect(navigationsLentesGardees($compte))->toBe(1);
});

it('garde un rapport sans les champs facultatifs', function (): void {
    $compte = User::factory()->create();
    $charge = array_diff_key(navigationLenteRapport(), array_flip([
        'origine', 'attente_du_worker_ms', 'connexion_ms', 'reponse_du_serveur_ms', 'temps_du_serveur_ms',
        'avant_affichage_ms', 'peinture_ms', 'fichiers_ms', 'reseau',
    ]));

    $this->actingAs($compte)->postJson(route('navigations-lentes.store'), $charge)->assertNoContent();

    expect(navigationsLentesGardees($compte))->toBe(1);
});

it('ne laisse entrer aucune page hors de celles de l’application, rangées, et chacune tient dans sa colonne', function (): void {
    $noms = PagesConnues::noms();

    expect($noms)->toBe(collect($noms)->sort()->values()->all());

    expect($noms)->toContain('Dashboard', 'Stats/Index', 'Workouts/Show')
        ->and(collect($noms)->every(fn (string $nom): bool => mb_strlen($nom) <= 100 && preg_match('#^[A-Za-z][A-Za-z0-9/]*$#', $nom) === 1))->toBeTrue();
});

it('n’écrit plus rien au-delà du plafond par minute, répond toujours 204, et reprend la minute suivante', function (): void {
    $compte = User::factory()->create();
    $this->actingAs($compte);

    foreach (range(1, NavigationLente::RAPPORTS_PAR_MINUTE + 5) as $envoi) {
        $this->postJson(route('navigations-lentes.store'), navigationLenteRapport())->assertNoContent();
    }

    expect(navigationsLentesGardees($compte))->toBe(NavigationLente::RAPPORTS_PAR_MINUTE);

    $this->travel(61)->seconds();
    $this->postJson(route('navigations-lentes.store'), navigationLenteRapport())->assertNoContent();

    expect(navigationsLentesGardees($compte))->toBe(NavigationLente::RAPPORTS_PAR_MINUTE + 1);
});

it('n’écrit plus rien au-delà du plafond par jour, et répond toujours 204', function (): void {
    $compte = User::factory()->create();
    $this->actingAs($compte);

    foreach (range(1, NavigationLente::RAPPORTS_PAR_JOUR) as $envoi) {
        if ($envoi % NavigationLente::RAPPORTS_PAR_MINUTE === 1) {
            $this->travel(61)->seconds();
        }

        $this->postJson(route('navigations-lentes.store'), navigationLenteRapport())->assertNoContent();
    }

    expect(navigationsLentesGardees($compte))->toBe(NavigationLente::RAPPORTS_PAR_JOUR);

    $this->travel(61)->seconds();
    $this->postJson(route('navigations-lentes.store'), navigationLenteRapport())->assertNoContent();

    expect(navigationsLentesGardees($compte))->toBe(NavigationLente::RAPPORTS_PAR_JOUR);
});

it('plafonne par adresse, tous comptes confondus, et répond toujours 204', function (): void {
    foreach (range(1, NavigationLente::RAPPORTS_PAR_ADRESSE_PAR_MINUTE + 5) as $envoi) {
        $this->actingAs(User::factory()->create())
            ->postJson(route('navigations-lentes.store'), navigationLenteRapport())
            ->assertNoContent();
    }

    expect(NavigationLente::query()->count())->toBe(NavigationLente::RAPPORTS_PAR_ADRESSE_PAR_MINUTE);
});

it('n’écrit plus rien une fois le plafond global du jour atteint, et répond toujours 204', function (): void {
    RateLimiter::increment(md5(NavigationLente::LIMITEUR.'global|jour'), 86_400, NavigationLente::RAPPORTS_GLOBAUX_PAR_JOUR);

    $this->actingAs(User::factory()->create())
        ->postJson(route('navigations-lentes.store'), navigationLenteRapport())
        ->assertNoContent();

    expect(NavigationLente::query()->count())->toBe(0);
});

it('ne touche pas un autre compte par le plafond du premier', function (): void {
    $premier = User::factory()->create();
    $second = User::factory()->create();

    foreach (range(1, NavigationLente::RAPPORTS_PAR_MINUTE + 1) as $envoi) {
        $this->actingAs($premier)->postJson(route('navigations-lentes.store'), navigationLenteRapport())->assertNoContent();
    }

    $this->actingAs($second)->postJson(route('navigations-lentes.store'), navigationLenteRapport())->assertNoContent();

    expect(navigationsLentesGardees($premier))->toBe(NavigationLente::RAPPORTS_PAR_MINUTE)
        ->and(navigationsLentesGardees($second))->toBe(1);
});

it('s’efface avec le compte', function (): void {
    $compte = User::factory()->create();
    $this->actingAs($compte)->postJson(route('navigations-lentes.store'), navigationLenteRapport())->assertNoContent();

    $compte->delete();

    expect(NavigationLente::query()->count())->toBe(0);
});
