<?php

declare(strict_types=1);

use Rector\Config\RectorConfig;
use Rector\DeadCode\Rector\ClassMethod\RemoveEmptyClassMethodRector;
use Rector\Php55\Rector\String_\StringClassNameToClassConstantRector;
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
    /*
     * Depuis Rector 2.9.8, la règle remplace aussi une classe nommée au milieu
     * d'un texte. Celle-ci est dépréciée par php-webdriver, et PHPStan refuse
     * sa constante : le message qui la nomme reste une chaîne.
     */
    ->withConfiguredRule(StringClassNameToClassConstantRector::class, [
        'Facebook\WebDriver\Exception\Internal\WebDriverCurlException',
    ])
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
