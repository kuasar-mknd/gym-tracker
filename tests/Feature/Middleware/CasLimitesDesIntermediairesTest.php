<?php

declare(strict_types=1);

use App\Http\Middleware\CleDesCopiesHorsLigne;
use App\Http\Middleware\HandleInertiaRequests;
use App\Http\Middleware\OublieLesParametresIllisibles;
use App\Http\Middleware\OuvreLaSession;
use App\Models\User;
use Illuminate\Auth\EloquentUserProvider;
use Illuminate\Auth\RequestGuard;
use Illuminate\Contracts\Auth\Factory;
use Illuminate\Contracts\Auth\Guard;
use Illuminate\Cookie\CookieJar;
use Illuminate\Database\Migrations\Migrator;
use Illuminate\Http\Request;
use Illuminate\Session\ArraySessionHandler;
use Illuminate\Session\Store;
use Symfony\Component\HttpFoundation\Response;

it('rend la reponse telle quelle quand la garde des comptes ne tient pas sa connexion en session', function (): void {
    $garde = new RequestGuard(fn (): null => null, Request::create('/x'), new EloquentUserProvider(app('hash'), User::class));
    $authentification = new readonly class($garde) implements Factory
    {
        public function __construct(private Guard $garde)
        {
        }

        public function guard($name = null): Guard
        {
            return $this->garde;
        }

        public function shouldUse($name): void
        {
        }
    };
    $middleware = new CleDesCopiesHorsLigne($authentification, new CookieJar());
    $reponse = new Response('ok');
    $requete = Request::create('/page');
    $requete->setLaravelSession(new Store('test', new ArraySessionHandler(10)));

    expect($middleware->handle($requete, fn (): Response => $reponse))->toBe($reponse);
});

it('retire la page illisible du corps JSON que la requete n a pas encore lu', function (): void {
    $requete = Request::create('/liste', 'POST', [], [], [], ['CONTENT_TYPE' => 'application/json'], '{"page":"abc","search":["x"],"autre":1}');

    app(OublieLesParametresIllisibles::class)->handle($requete, fn (): Response => new Response('ok'));

    expect($requete->json()->all())->toBe(['autre' => 1]);
});

it('laisse passer sans rien jeter une requete qui n a pas de session', function (): void {
    $requete = Request::create('/page');
    $reponse = new Response('ok');

    expect(app(HandleInertiaRequests::class)->handle($requete, fn (): Response => $reponse))->toBe($reponse);
});

it('ne compte aucune migration en attente quand la table des migrations n existe pas ou que la base ne repond pas', function (): void {
    $compter = new ReflectionMethod(HandleInertiaRequests::class, 'pendingMigrationCount');
    $middleware = app(HandleInertiaRequests::class);
    app()->detectEnvironment(fn (): string => 'local');

    $sansTable = Mockery::mock(Migrator::class);
    $sansTable->shouldReceive('repositoryExists')->andReturn(false);
    app()->instance('migrator', $sansTable);
    $sansTableRendue = $compter->invoke($middleware);

    $enPanne = Mockery::mock(Migrator::class);
    $enPanne->shouldReceive('repositoryExists')->andThrow(new RuntimeException('base muette'));
    app()->instance('migrator', $enPanne);
    $enPanneRendue = $compter->invoke($middleware);

    app()->detectEnvironment(fn (): string => 'testing');

    expect($sansTableRendue)->toBeNull()
        ->and($enPanneRendue)->toBeNull();
});

it('enregistre sans precaution une session ordinaire, et jamais une requete precognitive', function (): void {
    $enregistrer = new ReflectionMethod(OuvreLaSession::class, 'enregistrer');
    $middleware = app(OuvreLaSession::class);
    $session = new Store('test', $gestionnaire = new ArraySessionHandler(10));
    $session->put('cle', 'valeur');

    $precognitive = Request::create('/x', 'POST');
    $precognitive->attributes->set('precognitive', true);
    $ordinaire = Request::create('/x', 'POST');

    expect($enregistrer->invoke($middleware, $precognitive, $session))->toBeTrue()
        ->and($gestionnaire->read($session->getId()))->toBe('')
        ->and($enregistrer->invoke($middleware, $ordinaire, $session))->toBeTrue()
        ->and($gestionnaire->read($session->getId()))->not->toBe('');
});
