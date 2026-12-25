<?php

declare(strict_types=1);

use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use Symfony\Component\Yaml\Yaml;

/*
 * `auto-release.yml` pose le tag de la version que CHANGELOG.md inscrit en
 * tête, quand la CI et la passe de mutation sont vertes sur la pointe de main.
 * Le dépôt est public : un inconnu ouvre une PR depuis un fork, dont la branche
 * peut s'appeler main. Rien de ce qu'il fait ne doit poser un tag, et une
 * fusion d'un autre que le propriétaire non plus. Le script est rejoué contre
 * un faux `gh`, qui note chaque écriture.
 */

const RELEASE_SHA = '3295607b2ef4400f4810f8e2451f1cfa02f96a3f';

/**
 * @return array<string, mixed>
 */
function releaseAutomatiqueWorkflow(string $fichier = 'auto-release.yml'): array
{
    $workflow = Yaml::parseFile(base_path('.github/workflows/'.$fichier));

    assert(is_array($workflow));

    /** @var array<string, mixed> $workflow */
    return $workflow;
}

/**
 * Rejoue le script contre les réponses données, et rend son code et ses écritures.
 *
 * @param  array<string, mixed>  $change  ce qui s'écarte d'une version publiable
 * @return array{code: int|null, ecritures: list<string>, sortie: string}
 */
function releaseAutomatiqueRejouee(array $change = []): array
{
    $etat = array_replace([
        'pointe' => RELEASE_SHA,
        'journal' => "# Journal\n\n## [Unreleased]\n\n## [1.8.3] - 2026-12-25\n\n## [1.8.2] - 2026-12-18\n",
        'tags' => ['v1.8.1', 'v1.8.2'],
        'pr' => ['merged' => true, 'base' => 'main', 'depot' => 'proprio/depot', 'auteur' => 'proprio', 'fusion' => 'proprio'],
        'commitDeLaPr' => RELEASE_SHA,
        'ci.yml' => ['push'],
        'mutation.yml' => ['schedule'],
        'conclusion' => 'success',
    ], $change);

    /** @var array{pointe: string, journal: string, tags: list<string>, pr: array{merged: bool, base: string, depot: string, auteur: string, fusion: string}, commitDeLaPr: string, 'ci.yml': list<string>, 'mutation.yml': list<string>, conclusion: string} $etat */
    $runs = fn (array $evenements, string $conclusion = 'success'): array => ['workflow_runs' => array_map(fn (mixed $evenement): array => ['event' => $evenement, 'conclusion' => $conclusion], $evenements)];

    $dossier = storage_path('framework/testing/release-'.uniqid());
    File::ensureDirectoryExists($dossier);

    $reponses = [
        'commits/main' => ['sha' => $etat['pointe']],
        'git/matching-refs/tags/v' => array_map(fn (string $tag): array => ['ref' => 'refs/tags/'.$tag], $etat['tags']),
        'commits/'.RELEASE_SHA.'/pulls' => [['number' => 7, 'merge_commit_sha' => $etat['commitDeLaPr']]],
        'pulls/7' => [
            'merged' => $etat['pr']['merged'],
            'base' => ['ref' => $etat['pr']['base']],
            'head' => ['repo' => ['full_name' => $etat['pr']['depot']]],
            'user' => ['login' => $etat['pr']['auteur']],
            'merged_by' => ['login' => $etat['pr']['fusion']],
        ],
        'actions/workflows/ci.yml/runs' => $runs($etat['ci.yml']),
        'actions/workflows/mutation.yml/runs' => $runs($etat['mutation.yml'], $etat['conclusion']),
    ];

    foreach ($reponses as $chemin => $reponse) {
        File::put($dossier.'/'.str_replace('/', '_', $chemin).'.json', json_encode($reponse, JSON_THROW_ON_ERROR));
    }

    File::put($dossier.'/journal.md', $etat['journal']);
    File::put($dossier.'/gh', <<<'BASH'
        #!/usr/bin/env bash
        set -euo pipefail
        ici=$(dirname "$0"); chemin=''; filtre=''; ecrit=''; champs=''
        shift
        while [ $# -gt 0 ]; do
            case "$1" in
                -X) ecrit="$2"; shift ;;
                -f) champs="$champs $2"; shift ;;
                -H) shift ;;
                --jq) filtre="$2"; shift ;;
                --paginate) ;;
                *) chemin="${1#repos/proprio/depot/}" ;;
            esac
            shift
        done
        if [ -n "$ecrit" ]; then echo "$ecrit $chemin$champs" >> "$ici/ecritures"; exit 0; fi
        case "$chemin" in contents/*) cat "$ici/journal.md"; exit 0 ;; esac
        chemin="${chemin%%\?*}"
        jq -r "$filtre" "$ici/${chemin//\//_}.json"
        BASH);
    File::chmod($dossier.'/gh', 0755);

    $script = data_get(releaseAutomatiqueWorkflow(), 'jobs.tag.steps.0.run');
    assert(is_string($script));

    $resultat = Process::env([
        'PATH' => $dossier.':'.getenv('PATH'),
        'REPO' => 'proprio/depot',
        'PROPRIETAIRE' => 'proprio',
        'SHA' => RELEASE_SHA,
    ])->run(['bash', '-c', $script]);

    $ecritures = File::exists($dossier.'/ecritures') ? explode("\n", trim(File::get($dossier.'/ecritures'))) : [];
    File::deleteDirectory($dossier);

    return ['code' => $resultat->exitCode(), 'ecritures' => $ecritures, 'sortie' => $resultat->output().$resultat->errorOutput()];
}

it('pose le tag de la version en attente et lance la CI et la release dessus', function (): void {
    $rejeu = releaseAutomatiqueRejouee();

    expect($rejeu['code'])->toBe(0, $rejeu['sortie'])
        ->and($rejeu['ecritures'])->toBe([
            'POST git/refs ref=refs/tags/v1.8.3 sha='.RELEASE_SHA,
            'POST actions/workflows/ci.yml/dispatches ref=v1.8.3',
            'POST actions/workflows/release.yml/dispatches ref=v1.8.3',
        ]);
});

it('n’écrit rien quand la version ne vient pas du propriétaire ou n’est pas prête', function (array $change, int $code, string $raison): void {
    /** @var array<string, mixed> $change */
    $rejeu = releaseAutomatiqueRejouee($change);

    expect($rejeu['ecritures'])->toBe([])
        ->and($rejeu['code'])->toBe($code, $rejeu['sortie'])
        ->and($rejeu['sortie'])->toContain($raison);
})->with([
    'une PR écrite par un inconnu' => [['pr' => ['merged' => true, 'base' => 'main', 'depot' => 'inconnu/depot', 'auteur' => 'inconnu', 'fusion' => 'proprio']], 0, 'par le propriétaire'],
    'une PR venue d’un fork' => [['pr' => ['merged' => true, 'base' => 'main', 'depot' => 'inconnu/depot', 'auteur' => 'proprio', 'fusion' => 'proprio']], 0, 'par le propriétaire'],
    'une PR fusionnée par un autre' => [['pr' => ['merged' => true, 'base' => 'main', 'depot' => 'proprio/depot', 'auteur' => 'proprio', 'fusion' => 'collaborateur']], 0, 'par le propriétaire'],
    'une montée de Dependabot' => [['pr' => ['merged' => true, 'base' => 'main', 'depot' => 'proprio/depot', 'auteur' => 'dependabot[bot]', 'fusion' => 'proprio']], 0, 'par le propriétaire'],
    'une PR jamais fusionnée' => [['pr' => ['merged' => false, 'base' => 'main', 'depot' => 'proprio/depot', 'auteur' => 'proprio', 'fusion' => 'proprio']], 0, 'par le propriétaire'],
    'un commit sans PR' => [['commitDeLaPr' => 'autre'], 0, 'd\'aucune PR'],
    'un commit que main a dépassé' => [['pointe' => 'autre'], 0, 'main a avancé'],
    'une version déjà publiée' => [['tags' => ['v1.8.2', 'v1.8.3']], 0, 'v1.8.3 existe déjà'],
    'une version plus ancienne que la dernière' => [['tags' => ['v1.10.0']], 1, 'plus ancien que v1.10.0'],
    'une version qui porte une commande' => [['journal' => "## [1.8.3;id] - 2026-12-25\n"], 1, 'forme X.Y.Z'],
    'une CI verte de PR seulement' => [['ci.yml' => ['pull_request']], 0, 'ci.yml n\'a pas'],
    'une passe de mutation rouge' => [['conclusion' => 'failure'], 0, 'mutation.yml n\'a pas'],
    'aucune passe de mutation verte' => [['mutation.yml' => []], 0, 'mutation.yml n\'a pas'],
]);

it('ne se lance que pour un run réussi de main, dans ce dépôt, hors pull_request', function (): void {
    $workflow = releaseAutomatiqueWorkflow();

    expect($workflow['on'])->toBe(['workflow_run' => ['workflows' => ['CI', 'Mutation testing'], 'types' => ['completed'], 'branches' => ['main']]])
        ->and($workflow['permissions'])->toBe([])
        ->and(data_get($workflow, 'jobs'))->toHaveCount(1)
        ->and(data_get($workflow, 'jobs.tag.if'))->toBe("github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository && contains(fromJSON('[\"push\", \"schedule\", \"workflow_dispatch\"]'), github.event.workflow_run.event)")
        ->and(data_get($workflow, 'jobs.tag.permissions'))->toBe(['contents' => 'write', 'actions' => 'write', 'pull-requests' => 'read'])
        ->and(data_get($workflow, 'jobs.tag.steps'))->toHaveCount(1)
        ->and(data_get($workflow, 'jobs.tag.steps.0'))->not->toHaveKey('uses')
        ->and(data_get($workflow, 'jobs.tag.steps.0.run'))->not->toContain('${{');
});

it('ne publie jamais depuis une pull_request, et seulement sur main ou un tag', function (): void {
    expect(data_get(releaseAutomatiqueWorkflow('ci.yml'), 'jobs.build.if'))
        ->toBe("github.event_name != 'pull_request' && (github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/tags/v'))")
        ->and(releaseAutomatiqueWorkflow('ci.yml')['on'])->toHaveKeys(['push', 'pull_request', 'workflow_dispatch'])->toHaveCount(3)
        ->and(releaseAutomatiqueWorkflow('release.yml')['on'])->toHaveKeys(['push', 'workflow_dispatch'])->toHaveCount(2)
        ->and(data_get(releaseAutomatiqueWorkflow('release.yml'), 'jobs.promotion.if'))->toBe("startsWith(github.ref, 'refs/tags/v')")
        ->and(data_get(releaseAutomatiqueWorkflow('release.yml'), 'jobs.release.needs'))->toBe('promotion');
});

it('lit la conclusion des runs dans la réponse, sans le filtre de statut en retard de l’API', function (string $fichier): void {
    $workflow = File::get(base_path('.github/workflows/'.$fichier));

    expect(preg_match('/runs\?[^"]*status=/', $workflow))->toBe(0)
        ->and($workflow)->toContain('select(.conclusion == "success"');
})->with(['auto-release.yml', 'release.yml']);

it('scanne les secrets du dernier commit quand la CI se lance à la main, comme pour un push', function (): void {
    $etapes = data_get(releaseAutomatiqueWorkflow('ci.yml'), 'jobs.secrets.steps');
    assert(is_array($etapes));

    $scan = collect($etapes)->firstWhere('name', 'TruffleHog');

    expect(data_get($scan, 'with.base'))->toBe("\${{ github.event_name == 'workflow_dispatch' && format('{0}~1', github.sha) || '' }}")
        ->and(data_get($scan, 'with.head'))->toBe("\${{ github.event_name == 'workflow_dispatch' && github.sha || '' }}")
        ->and($scan)->not->toHaveKey('if');
});
