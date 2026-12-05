<?php

declare(strict_types=1);

use App\Support\Sante\LecteurDesReglagesDeLaBase;
use App\Support\Sante\MesureDeLaBase;
use App\Support\Sante\ReglagesDeRedisCheck;
use App\Support\TempsDuServeur\MesureDuTempsServeur;

/**
 * Une mesure de la base sans compteur : ce qu'un relevé fait d'une base qui n'en rend aucun.
 */
function santeMesureSansCompteur(): MesureDeLaBase
{
    $classe = new ReflectionClass(MesureDeLaBase::class);
    $mesure = $classe->newInstanceWithoutConstructor();

    foreach (['fenetre' => 60, 'reglages' => [], 'ecarts' => [], 'maximums' => [null, null], 'enCours' => [null, null], 'nonRendus' => []] as $nom => $valeur) {
        $classe->getProperty($nom)->setValue($mesure, $valeur);
    }

    return $mesure;
}

it('ne compte aucune attente de verrou quand la base ne rend aucun compteur', function (): void {
    expect(santeMesureSansCompteur()->attentes())->toBeNull();
});

it('ecrit « non rendu » pour un compteur de synchronisation que la base ne rend pas', function (): void {
    $fsync = new ReflectionMethod(MesureDeLaBase::class, 'fsync');

    expect($fsync->invoke(santeMesureSansCompteur(), 'Innodb_data_fsyncs', 'du fichier de données'))
        ->toBe(MesureDeLaBase::NON_RENDU.' du fichier de données');
});

it('ne lit aucune valeur quand on ne demande aucun nom', function (): void {
    $lire = new ReflectionMethod(LecteurDesReglagesDeLaBase::class, 'lireLesValeurs');

    expect($lire->invoke(new LecteurDesReglagesDeLaBase(), 'SHOW GLOBAL STATUS', []))->toBe([]);
});

it('ne note aucune requete avant que la mesure du temps du serveur ait demarre', function (): void {
    $mesure = new MesureDuTempsServeur();

    $mesure->compterUneRequeteSql(12.0);

    expect(new ReflectionProperty($mesure, 'nombreDeRequetesSql')->getValue($mesure))->toBe(0);
});

it('juge un redemarrage de Redis a son age quand aucun identifiant de processus n est connu', function (): void {
    $redemarre = new ReflectionMethod(ReglagesDeRedisCheck::class, 'aRedemarre');
    $controle = ReglagesDeRedisCheck::new();
    $avant = ['run_id' => null, 'uptime' => 100, 'compteurs' => []];

    expect($redemarre->invoke($controle, ['uptime_in_seconds' => '10'], $avant))->toBeTrue()
        ->and($redemarre->invoke($controle, ['uptime_in_seconds' => '500'], $avant))->toBeFalse();
});

it('ne relit pas une instance qui n est pas un tableau', function (): void {
    $relue = new ReflectionMethod(ReglagesDeRedisCheck::class, 'instanceRelue');

    expect($relue->invoke(ReglagesDeRedisCheck::new(), 'pas un tableau'))->toBeNull();
});
