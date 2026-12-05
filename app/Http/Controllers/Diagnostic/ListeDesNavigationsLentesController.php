<?php

declare(strict_types=1);

namespace App\Http\Controllers\Diagnostic;

use App\Services\Diagnostic\EnveloppeDeDiagnostic;
use App\Services\Diagnostic\EnveloppeRendue;
use App\Services\Diagnostic\FenetreDeDiagnostic;
use App\Services\Diagnostic\Projections\ProjectionDesNavigationsLentes;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/**
 * `GET /diagnostic/v1/navigations-lentes`, sous la portée `NavigationsLentes` :
 * les navigations lentes des vingt-quatre dernières heures, groupées par
 * destination et par type (au plus 50 groupes, lus sur les 5 000 dernières
 * lignes des comptes vérifiés). Des nombres, des dates et des vocabulaires
 * fermés : jamais de texte libre, de compte ni d'adresse, et pas de détail,
 * donc rien sous `non_fiable`. Aucun paramètre : l'audit n'en garde pas.
 */
final class ListeDesNavigationsLentesController extends DiagnosticController
{
    public function __invoke(Request $requete): Response
    {
        $maintenant = now();

        return $this->servir($requete, static function () use ($maintenant): EnveloppeRendue {
            $donnees = ['navigations_lentes' => new ProjectionDesNavigationsLentes()->liste(FenetreDeDiagnostic::depuis(null, $maintenant))];

            return new EnveloppeDeDiagnostic()(
                $donnees,
                $maintenant,
                tronque: EnveloppeDeDiagnostic::signale($donnees, 'tronque'),
                echantillon: EnveloppeDeDiagnostic::signale($donnees, 'echantillon'),
            );
        });
    }
}
