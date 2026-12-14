<?php

declare(strict_types=1);

use Rector\Config\RectorConfig;
use Rector\DeadCode\Rector\ClassMethod\RemoveEmptyClassMethodRector;
use Rector\Php74\Rector\Closure\ClosureToArrowFunctionRector;

return RectorConfig::configure()
    ->withPaths([
        __DIR__.'/app',
        __DIR__.'/bootstrap',
        __DIR__.'/config',
        __DIR__.'/public',
        __DIR__.'/resources',
        __DIR__.'/routes',
        __DIR__.'/tests',
    ])
    ->withPhpSets(php85: true)
    ->withPreparedSets(
        deadCode: true,
        typeDeclarations: true
    )
    /*
     * Rector 2.9.5 sort cette règle de ses jeux PHP : le dépôt garde les
     * fonctions fléchées pour une closure d'un seul return.
     */
    ->withRules([ClosureToArrowFunctionRector::class])
    ->withSkip([
        __DIR__.'/bootstrap/cache',
        /*
         * Depuis Rector 2.9, la règle lit aussi les classes anonymes. Dans ces
         * tests, la méthode vide est le sujet du faux : le parcours que nomme
         * un DuskTestCase anonyme, ou le handle() dont la garde lit la signature.
         */
        RemoveEmptyClassMethodRector::class => [
            __DIR__.'/tests/Feature/Conventions/LesParcoursPartentDUnChromeChaudTest.php',
            __DIR__.'/tests/Feature/Conventions/UnTravailEnFileSansSonModeleSeSupprimeTest.php',
            __DIR__.'/tests/Unit/GardeDesParcoursTest.php',
            __DIR__.'/tests/Unit/LeNavigateurRenduALaClasseQuitteLApplicationTest.php',
            __DIR__.'/tests/Unit/UnParcoursBloqueTombeViteTest.php',
        ],
    ]);
