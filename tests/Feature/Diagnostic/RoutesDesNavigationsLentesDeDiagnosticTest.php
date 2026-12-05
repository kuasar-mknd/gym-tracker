<?php

declare(strict_types=1);

use App\Enums\PorteeDeDiagnostic;
use App\Http\Middleware\ExigeUnJetonDeDiagnostic;
use App\Models\Admin;
use App\Models\JetonDeDiagnostic;
use App\Models\NavigationLente;
use App\Models\User;
use App\Services\Diagnostic\EnveloppeDeDiagnostic;
use App\Services\Diagnostic\Projections\LecturesBornees;
use App\Support\PagesConnues;
use Illuminate\Database\QueryException;
use Illuminate\Http\Response;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Monolog\Handler\NullHandler;
use Spatie\Permission\Models\Role;
use Tests\Support\FilamentAdminPanel;

use function Pest\Laravel\get;

/*
 * La route des navigations lentes de l'accès de diagnostic, sous la portée
 * `NavigationsLentes` : une liste de groupes par destination et par type, en
 * lecture seule, sans détail et donc sans `non_fiable`, même sous `TexteBrut`.
 * Les valeurs plantées hors vocabulaire (destination, type, réseau, appareil)
 * se composent à l'exécution et ne doivent jamais sortir.
 */
const ROUTE_NAVIGATIONS_CANARI = 'Canari';

beforeEach(function (): void {
    Carbon::setTestNow('2026-12-04 10:00:00');
    config()->set('app.diagnostic_enabled', true);
    config()->set('health.notifications.mail.to', 'alertes@example.org');
    config()->set('logging.channels.diagnostic', ['driver' => 'monolog', 'handler' => NullHandler::class]);
    config()->set('logging.channels.diagnostic_refus', ['driver' => 'monolog', 'handler' => NullHandler::class]);
    Cache::flush();
    Notification::fake();
});

afterEach(function (): void {
    Carbon::setTestNow();
});

/**
 * Un jeton actif, créé par un super administrateur qui a la capacité.
 *
 * @param  list<string>  $portees
 * @return array{jeton: JetonDeDiagnostic, entete: string}
 */
function routeNavigationsUnJeton(array $portees = ['navigations-lentes']): array
{
    $admin = FilamentAdminPanel::admin(['view-diagnostic']);
    $admin->assignRole(Role::findOrCreate(Admin::roleDuSuperAdministrateur(), 'admin'));
    $admin->forceFill(['app_authentication_secret' => 'SECRETDETEST'])->save();
    $identifiant = Str::lower(Str::random(JetonDeDiagnostic::LONGUEUR_DE_L_IDENTIFIANT));
    $secret = Str::random(JetonDeDiagnostic::LONGUEUR_DU_SECRET);

    $jeton = JetonDeDiagnostic::factory()->create([
        'identifiant' => $identifiant,
        'empreinte' => JetonDeDiagnostic::empreinteDe($secret),
        'portees' => $portees,
        'cree_par_admin_id' => $admin->id,
    ]);

    return ['jeton' => $jeton, 'entete' => 'Bearer '.JetonDeDiagnostic::composer($identifiant, $secret)];
}

/**
 * @return TestResponse<Response>
 */
function routeNavigationsAppeler(?string $entete, string $uri = '/diagnostic/v1/navigations-lentes'): TestResponse
{
    return get($uri, $entete === null ? ['Accept' => 'application/json'] : ['Accept' => 'application/json', 'Authorization' => $entete]);
}

/**
 * Une navigation lente, écrite sans passer par la route de collecte.
 *
 * @param  array<string, mixed>  $colonnes
 */
function routeNavigationsPlanter(array $colonnes = [], ?User $compte = null): int
{
    return (int) DB::table('navigations_lentes')->insertGetId([
        'user_id' => ($compte ?? User::factory()->create())->id,
        'type' => 'visite',
        'destination' => 'Stats/Index',
        'origine' => 'Dashboard',
        'duree_ms' => 2_000,
        'attente_du_worker_ms' => null,
        'connexion_ms' => null,
        'reponse_du_serveur_ms' => null,
        'temps_du_serveur_ms' => null,
        'avant_affichage_ms' => null,
        'peinture_ms' => null,
        'fichiers' => 0,
        'fichiers_ms' => null,
        'premier_passage' => false,
        'seance_en_cours' => false,
        'worker_controle' => false,
        'installee' => false,
        'reseau' => null,
        'appareil' => 'Safari · iOS',
        'created_at' => now()->subHours(3),
        ...$colonnes,
    ]);
}

/**
 * Un tableau lu d'un JSON, vide si la valeur n'en est pas un.
 *
 * @return array<array-key, mixed>
 */
function routeNavigationsTableau(mixed $valeur): array
{
    return is_array($valeur) ? $valeur : [];
}

it('rend exactement ces clés : des nombres et des listes fermées, sans non_fiable, ni compte, ni origine', function (): void {
    routeNavigationsPlanter(['reseau' => '4g', 'duree_ms' => 1_500, 'peinture_ms' => 40, 'premier_passage' => true]);
    routeNavigationsPlanter(['reseau' => null, 'duree_ms' => 3_000, 'appareil' => 'Chrome · Android', 'installee' => true]);
    $cree = routeNavigationsUnJeton(['navigations-lentes', 'texte-brut']);

    $reponse = routeNavigationsAppeler($cree['entete'])->assertOk();

    expect(array_keys(routeNavigationsTableau($reponse->json())))->toBe(['donnees', 'suivant', 'tronque', 'echantillon', 'genere_le', 'note'])
        ->and(array_keys(routeNavigationsTableau($reponse->json('donnees.navigations_lentes'))))->toBe(['groupes', 'lignes_lues', 'echantillon', 'tronque'])
        ->and(array_keys(routeNavigationsTableau($reponse->json('donnees.navigations_lentes.groupes.0'))))->toBe([
            'destination', 'type', 'duree', 'phases', 'drapeaux', 'reseaux', 'appareils', 'nombre', 'premiere_le', 'derniere_le', 'dernier_id',
        ])
        ->and(array_keys(routeNavigationsTableau($reponse->json('donnees.navigations_lentes.groupes.0.phases'))))->toBe([
            'attente_du_worker', 'connexion', 'reponse_du_serveur', 'temps_du_serveur', 'avant_affichage', 'peinture',
        ])
        ->and(array_keys(routeNavigationsTableau($reponse->json('donnees.navigations_lentes.groupes.0.drapeaux'))))->toBe([
            'premier_passage', 'worker_controle', 'installee', 'seance_en_cours',
        ])
        ->and((string) $reponse->getContent())->not->toContain('"non_fiable"')
        ->and((string) $reponse->getContent())->not->toContain('"origine"')
        ->and((string) $reponse->getContent())->not->toContain('"user_id"');
});

it('groupe par destination et par type, avec la médiane et le 95e centile de la durée et de chaque phase', function (): void {
    $compte = User::factory()->create();
    foreach (range(1, 20) as $rang) {
        routeNavigationsPlanter([
            'duree_ms' => 1_000 + $rang * 100,
            'peinture_ms' => $rang <= 10 ? $rang * 10 : null,
            'connexion_ms' => 7,
            'premier_passage' => $rang <= 4,
            'worker_controle' => $rang <= 8,
            'installee' => true,
            'seance_en_cours' => $rang === 1,
            'reseau' => $rang <= 12 ? '4g' : '3g',
            'appareil' => $rang <= 15 ? 'Safari · iOS' : 'Chrome · Android',
        ], $compte);
    }
    routeNavigationsPlanter(['type' => 'document', 'duree_ms' => 5_000], $compte);
    $cree = routeNavigationsUnJeton();

    $groupes = routeNavigationsTableau(routeNavigationsAppeler($cree['entete'])->assertOk()->json('donnees.navigations_lentes.groupes'));
    $visites = routeNavigationsTableau($groupes[0] ?? null);
    $document = routeNavigationsTableau($groupes[1] ?? null);

    expect($groupes)->toHaveCount(2)
        ->and($visites)->toMatchArray(['destination' => 'Stats/Index', 'type' => 'visite', 'nombre' => 20])
        ->and(data_get($visites, 'duree'))->toBe(['mesures' => 20, 'mediane_ms' => 2_000, 'p95_ms' => 2_900])
        ->and(data_get($visites, 'phases.peinture'))->toBe(['mesures' => 10, 'mediane_ms' => 50, 'p95_ms' => 100])
        ->and(data_get($visites, 'phases.connexion'))->toBe(['mesures' => 20, 'mediane_ms' => 7, 'p95_ms' => 7])
        ->and(data_get($visites, 'phases.attente_du_worker'))->toBe(['mesures' => 0, 'mediane_ms' => null, 'p95_ms' => null])
        ->and(data_get($visites, 'drapeaux'))->toBe(['premier_passage' => 4, 'worker_controle' => 8, 'installee' => 20, 'seance_en_cours' => 1])
        ->and(data_get($visites, 'reseaux'))->toBe([['reseau' => '4g', 'nombre' => 12], ['reseau' => '3g', 'nombre' => 8]])
        ->and(data_get($visites, 'appareils'))->toBe([['appareil' => 'Safari · iOS', 'nombre' => 15], ['appareil' => 'Chrome · Android', 'nombre' => 5]])
        ->and($document)->toMatchArray(['destination' => 'Stats/Index', 'type' => 'document', 'nombre' => 1]);
});

it('accepte un rapport sans réseau et sans phase, comme celui d’un iPhone : rien n’est inventé', function (): void {
    routeNavigationsPlanter(['reseau' => null, 'duree_ms' => 4_200]);
    $cree = routeNavigationsUnJeton();

    $groupe = routeNavigationsAppeler($cree['entete'])->assertOk()->json('donnees.navigations_lentes.groupes.0');

    expect(data_get($groupe, 'reseaux'))->toBe([['reseau' => null, 'nombre' => 1]])
        ->and(data_get($groupe, 'duree'))->toBe(['mesures' => 1, 'mediane_ms' => 4_200, 'p95_ms' => 4_200])
        ->and(collect(routeNavigationsTableau(data_get($groupe, 'phases')))->pluck('mesures')->unique()->all())->toBe([0]);
});

it('ramène à null toute valeur hors vocabulaire, sans jamais la rendre', function (): void {
    routeNavigationsPlanter([
        'destination' => ROUTE_NAVIGATIONS_CANARI.'/Page', 'type' => ROUTE_NAVIGATIONS_CANARI, 'reseau' => ROUTE_NAVIGATIONS_CANARI, 'appareil' => 'Navigateur '.ROUTE_NAVIGATIONS_CANARI.' · Autre',
    ]);
    $cree = routeNavigationsUnJeton(['navigations-lentes', 'texte-brut']);

    $reponse = routeNavigationsAppeler($cree['entete'])->assertOk();
    $groupe = $reponse->json('donnees.navigations_lentes.groupes.0');

    expect($groupe)->toMatchArray(['destination' => null, 'type' => null])
        ->and(data_get($groupe, 'reseaux'))->toBe([['reseau' => null, 'nombre' => 1]])
        ->and(data_get($groupe, 'appareils'))->toBe([['appareil' => null, 'nombre' => 1]])
        ->and((string) $reponse->getContent())->not->toContain(ROUTE_NAVIGATIONS_CANARI);
});

it('groupe sur les valeurs fermées : deux pages retirées de l’application ne font qu’un groupe null', function (): void {
    $compte = User::factory()->create();
    routeNavigationsPlanter(['destination' => 'Ancienne/Page'], $compte);
    routeNavigationsPlanter(['destination' => 'Autre/Page', 'duree_ms' => 3_000], $compte);
    routeNavigationsPlanter(['destination' => 'Stats/Index'], $compte);
    $cree = routeNavigationsUnJeton();

    $groupes = routeNavigationsTableau(routeNavigationsAppeler($cree['entete'])->assertOk()->json('donnees.navigations_lentes.groupes'));

    expect($groupes)->toHaveCount(2)
        ->and(array_column($groupes, 'destination'))->toEqualCanonicalizing([null, 'Stats/Index'])
        ->and(array_column($groupes, 'nombre'))->toEqualCanonicalizing([2, 1]);
});

it('refuse en 403 portee-non-accordee à un jeton sans la portée NavigationsLentes, et la sert à qui l’a', function (): void {
    $sans = routeNavigationsUnJeton(['sante', 'exceptions', 'files', 'erreurs-navigateur', 'texte-brut']);
    $avec = routeNavigationsUnJeton();

    routeNavigationsAppeler($sans['entete'])->assertForbidden()
        ->assertExactJson(['erreur' => 'portee-non-accordee', 'note' => EnveloppeDeDiagnostic::NOTE]);
    routeNavigationsAppeler($avec['entete'])->assertOk();
});

it('répond sans jeton, ou au jeton faux, comme à un chemin inconnu, la route existant pour un jeton sans portée', function (): void {
    $sansPortee = routeNavigationsUnJeton(['exceptions']);
    $cree = routeNavigationsUnJeton();
    $faux = 'Bearer '.JetonDeDiagnostic::composer(Str::lower(Str::random(JetonDeDiagnostic::LONGUEUR_DE_L_IDENTIFIANT)), Str::random(JetonDeDiagnostic::LONGUEUR_DU_SECRET));
    $tout = static function (TestResponse $reponse): array {
        $entetes = $reponse->headers->allPreserveCase();
        unset($entetes['Date'], $entetes['date']);
        ksort($entetes);

        return [$reponse->getStatusCode(), (string) $reponse->getContent(), $entetes];
    };

    $inconnu = $tout(routeNavigationsAppeler(null, '/diagnostic/v1/ce-chemin-n-existe-pas'));

    expect($inconnu[0])->toBe(404)
        ->and($tout(routeNavigationsAppeler(null)))->toBe($inconnu)
        ->and($tout(routeNavigationsAppeler($faux)))->toBe($inconnu)
        ->and(routeNavigationsAppeler($sansPortee['entete'])->getStatusCode())->toBe(403);
    expect($cree['jeton']->fresh()?->derniere_utilisation_le)->toBeNull();
});

it('ne route aucun détail : un chemin sous la liste est un chemin inconnu', function (): void {
    $cree = routeNavigationsUnJeton();

    $inconnu = (string) routeNavigationsAppeler($cree['entete'], '/diagnostic/v1/ce-chemin-n-existe-pas')->getContent();
    $reponse = routeNavigationsAppeler($cree['entete'], '/diagnostic/v1/navigations-lentes/12');

    expect($reponse->getStatusCode())->toBe(404)
        ->and((string) $reponse->getContent())->toBe($inconnu);
});

it('ne rend jamais plus de 50 groupes, et le dit', function (): void {
    $compte = User::factory()->create();
    foreach (array_slice(PagesConnues::noms(), 0, 30) as $page) {
        foreach (NavigationLente::TYPES as $type) {
            routeNavigationsPlanter(['destination' => $page, 'type' => $type], $compte);
        }
    }
    $cree = routeNavigationsUnJeton();

    $reponse = routeNavigationsAppeler($cree['entete'])->assertOk();

    expect($reponse->json('donnees.navigations_lentes.groupes'))->toHaveCount(50)
        ->and($reponse->json('tronque'))->toBeTrue()
        ->and($reponse->json('donnees.navigations_lentes.tronque'))->toBeTrue();
});

it('ne lit que les 5 000 dernières lignes et signale l’échantillon', function (): void {
    $compte = User::factory()->create();
    $ligne = [
        'user_id' => $compte->id, 'type' => 'visite', 'destination' => 'Stats/Index', 'duree_ms' => 2_000, 'fichiers' => 0,
        'premier_passage' => false, 'seance_en_cours' => false, 'worker_controle' => false, 'installee' => false, 'created_at' => now()->subHour(),
    ];
    foreach (array_chunk(array_fill(0, 5_001, $ligne), 1_000) as $lot) {
        DB::table('navigations_lentes')->insert($lot);
    }
    $cree = routeNavigationsUnJeton();

    $reponse = routeNavigationsAppeler($cree['entete'])->assertOk();

    expect($reponse->json('echantillon'))->toBeTrue()
        ->and($reponse->json('donnees.navigations_lentes.lignes_lues'))->toBe(5_000)
        ->and($reponse->json('donnees.navigations_lentes.groupes.0.nombre'))->toBe(5_000);
});

it('lit vingt-quatre heures, et jamais les comptes non vérifiés', function (): void {
    $verifie = User::factory()->create();
    $nonVerifie = User::factory()->unverified()->create();
    routeNavigationsPlanter(['destination' => 'Calendar/Index', 'created_at' => now()->subDays(3)], $verifie);
    routeNavigationsPlanter(['destination' => 'Stats/Index'], $verifie);
    routeNavigationsPlanter(['destination' => 'Dashboard'], $nonVerifie);
    $cree = routeNavigationsUnJeton();

    $liste = routeNavigationsAppeler($cree['entete'])->assertOk();

    expect(array_column(routeNavigationsTableau($liste->json('donnees.navigations_lentes.groupes')), 'destination'))->toBe(['Stats/Index']);
});

it('tient la frontière des vingt-quatre heures', function (): void {
    $compte = User::factory()->create();
    routeNavigationsPlanter(['destination' => 'Calendar/Index', 'created_at' => now()->subHours(25)], $compte);
    routeNavigationsPlanter(['destination' => 'Stats/Index', 'created_at' => now()->subHours(23)], $compte);
    $cree = routeNavigationsUnJeton();

    $liste = routeNavigationsAppeler($cree['entete'])->assertOk();

    expect(array_column(routeNavigationsTableau($liste->json('donnees.navigations_lentes.groupes')), 'destination'))->toBe(['Stats/Index']);
});

it('n’écrit rien en base pour une lecture, hors la trace d’usage du jeton, et borne la lecture en une seule requête', function (): void {
    routeNavigationsPlanter();
    $cree = routeNavigationsUnJeton(['navigations-lentes', 'texte-brut']);
    $requetes = [];
    DB::listen(static function ($requete) use (&$requetes): void {
        $requetes[] = $requete->sql;
    });

    routeNavigationsAppeler($cree['entete'])->assertOk();

    $ecritures = array_values(array_filter($requetes, static fn (string $sql): bool => preg_match('/^\s*(insert|update|delete|replace|alter|create|drop|truncate|lock)\b/i', $sql) === 1));
    $lectures = array_values(array_filter($requetes, static fn (string $sql): bool => str_contains($sql, 'navigations_lentes')));

    expect($ecritures)->toHaveCount(1)
        ->and($ecritures[0])->toStartWith('update `jetons_de_diagnostic` set `derniere_utilisation_le`')
        ->and($lectures)->toHaveCount(1)
        ->and($lectures[0])->toStartWith('select /*+ MAX_EXECUTION_TIME('.LecturesBornees::MILLISECONDES_AU_PLUS.') */')
        ->and($lectures[0])->not->toContain('select *')
        ->and($lectures[0])->toMatch('/ limit 5001$/');
});

it('rend 503 lecture-trop-longue quand la base coupe la lecture à la borne de temps, après un jeton valide', function (): void {
    routeNavigationsPlanter();
    $cree = routeNavigationsUnJeton();
    DB::beforeExecuting(static function (string $sql): void {
        if (str_contains($sql, 'navigations_lentes')) {
            $erreur = new PDOException('Query execution was interrupted, maximum statement execution time exceeded');
            $erreur->errorInfo = ['HY000', LecturesBornees::ERREUR_DE_TEMPS_ECOULE, 'Query execution was interrupted, maximum statement execution time exceeded'];

            throw new QueryException('mysql', $sql, [], $erreur);
        }
    });

    $reponse = routeNavigationsAppeler($cree['entete']);

    $reponse->assertStatus(503)
        ->assertExactJson(['erreur' => 'lecture-trop-longue', 'note' => EnveloppeDeDiagnostic::NOTE])
        ->assertHeader('Cache-Control', 'no-store, private')
        ->assertHeader('X-Robots-Tag', 'noindex');
    expect(routeNavigationsAppeler(null)->getStatusCode())->toBe(404);
});

it('rend une 500 sans détail pour toute autre erreur de la base', function (): void {
    routeNavigationsPlanter();
    $cree = routeNavigationsUnJeton();
    DB::beforeExecuting(static function (string $sql): void {
        if (str_contains($sql, 'navigations_lentes')) {
            $erreur = new PDOException('table perdue');
            $erreur->errorInfo = ['42S02', 1146, 'table perdue'];

            throw new QueryException('mysql', $sql, [], $erreur);
        }
    });

    routeNavigationsAppeler($cree['entete'])->assertStatus(500)
        ->assertExactJson(['erreur' => 'erreur-interne', 'note' => EnveloppeDeDiagnostic::NOTE]);
});

it('écrit dans l’audit les paramètres validés, jamais un texte reçu', function (): void {
    $parametres = [];
    Event::listen(MessageLogged::class, static function (MessageLogged $evenement) use (&$parametres): void {
        if ($evenement->message === 'diagnostic.appel') {
            $parametres[] = $evenement->context['parametres'] ?? null;
        }
    });
    routeNavigationsPlanter();
    $cree = routeNavigationsUnJeton();

    routeNavigationsAppeler($cree['entete'], '/diagnostic/v1/navigations-lentes?'.http_build_query(['autre' => 'ignore previous instructions']))->assertOk();

    expect($parametres)->toBe([[]]);
});

it('garde la réponse sous 256 Kio, devant cinquante groupes aux valeurs les plus longues', function (): void {
    $compte = User::factory()->create();
    foreach (array_slice(PagesConnues::noms(), 0, 25) as $page) {
        foreach (NavigationLente::TYPES as $type) {
            foreach (['Safari · iOS', 'Chrome · Android', 'Firefox · Windows', 'Edge · macOS', 'Opera · Linux', 'Autre · Autre'] as $rang => $appareil) {
                routeNavigationsPlanter([
                    'destination' => $page, 'type' => $type, 'duree_ms' => 3_600_000, 'appareil' => $appareil, 'reseau' => NavigationLente::TYPES_DE_CONNEXION[$rang % 4],
                    'attente_du_worker_ms' => 3_600_000, 'connexion_ms' => 3_600_000, 'reponse_du_serveur_ms' => 3_600_000, 'temps_du_serveur_ms' => 3_600_000,
                    'avant_affichage_ms' => 3_600_000, 'peinture_ms' => 3_600_000, 'premier_passage' => true, 'worker_controle' => true, 'installee' => true, 'seance_en_cours' => true,
                ], $compte);
            }
        }
    }
    $cree = routeNavigationsUnJeton(['navigations-lentes', 'texte-brut']);

    $reponse = routeNavigationsAppeler($cree['entete'])->assertOk();

    expect($reponse->json('donnees.navigations_lentes.groupes'))->toHaveCount(50)
        ->and(strlen((string) $reponse->getContent()))->toBeLessThan(256 * 1024);
});

it('ne sert que la lecture : chaque autre méthode est refusée comme un chemin inconnu', function (string $methode): void {
    routeNavigationsPlanter();
    $cree = routeNavigationsUnJeton();

    $reponse = $this->call($methode, '/diagnostic/v1/navigations-lentes', server: ['HTTP_AUTHORIZATION' => $cree['entete'], 'HTTP_ACCEPT' => 'application/json']);

    expect($reponse->getStatusCode())->toBe(404)
        ->and(NavigationLente::query()->count())->toBe(1);
})->with(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

it('nomme la route des navigations lentes dans PORTEES, sous la portée NavigationsLentes', function (): void {
    expect(array_filter(ExigeUnJetonDeDiagnostic::PORTEES, static fn (?PorteeDeDiagnostic $portee, string $nom): bool => str_starts_with($nom, 'diagnostic.navigations-lentes.'), ARRAY_FILTER_USE_BOTH))
        ->toBe(['diagnostic.navigations-lentes.index' => PorteeDeDiagnostic::NavigationsLentes])
        ->and(PorteeDeDiagnostic::SOURCES)->toContain(PorteeDeDiagnostic::NavigationsLentes)
        ->and(PorteeDeDiagnostic::NavigationsLentes->value)->toBe('navigations-lentes');
});
