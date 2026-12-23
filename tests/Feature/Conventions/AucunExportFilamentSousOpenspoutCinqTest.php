<?php

declare(strict_types=1);

use Illuminate\Support\Facades\File;

/*
 * openspout 5 est imposé à Filament, qui n'accepte que la 4, pour un correctif
 * de sécurité. L'export Excel de Filament tombe en erreur avec elle : tant que
 * l'alias est dans composer.json, aucun export ne s'ajoute à l'application
 * (.ai/rules/dependencies.md).
 */

/**
 * Le code se sert-il des exports de Filament, ou d'openspout ?
 */
function sertUnExportFilament(string $code): bool
{
    return preg_match('/Filament\\\\Actions\\\\(Export|Exports\\\\)|\bExport(Bulk)?Action\b|\bOpenSpout\\\\/', $code) === 1;
}

it('n’offre aucun export Filament tant qu’openspout 5 est imposé par un alias', function (): void {
    /** @var array{require: array<string, string>} $manifeste */
    $manifeste = json_decode(File::get(base_path('composer.json')), true, 512, JSON_THROW_ON_ERROR);

    expect($manifeste['require']['openspout/openspout'] ?? '')->toContain(' as 4.');

    $fautifs = collect(File::allFiles(app_path()))
        ->filter(fn (SplFileInfo $fichier): bool => $fichier->getExtension() === 'php'
            && sertUnExportFilament(File::get($fichier->getPathname())))
        ->map(fn (SplFileInfo $fichier): string => $fichier->getPathname())
        ->values()
        ->all();

    expect($fautifs)->toBe([]);
});

it('reconnaît un export Filament', function (string $code, bool $attendu): void {
    expect(sertUnExportFilament($code))->toBe($attendu);
})->with([
    'action' => ['use Filament\Actions\ExportAction;', true],
    'action groupée' => ['use Filament\Actions\ExportBulkAction;', true],
    'exporteur' => ['use Filament\Actions\Exports\Exporter;', true],
    'openspout' => ['use OpenSpout\Writer\XLSX\Writer;', true],
    'autre action' => ['use Filament\Actions\EditAction;', false],
]);
