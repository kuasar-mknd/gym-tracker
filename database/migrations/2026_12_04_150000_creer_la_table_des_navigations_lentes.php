<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class() extends Migration
{
    public function up(): void
    {
        Schema::create('navigations_lentes', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('type', 16);
            $table->string('destination', 100);
            $table->string('origine', 100)->nullable();
            $table->unsignedInteger('duree_ms');
            $table->unsignedInteger('attente_du_worker_ms')->nullable();
            $table->unsignedInteger('connexion_ms')->nullable();
            $table->unsignedInteger('reponse_du_serveur_ms')->nullable();
            $table->unsignedInteger('temps_du_serveur_ms')->nullable();
            $table->unsignedInteger('avant_affichage_ms')->nullable();
            $table->unsignedInteger('peinture_ms')->nullable();
            $table->unsignedSmallInteger('fichiers')->default(0);
            $table->unsignedInteger('fichiers_ms')->nullable();
            $table->boolean('premier_passage');
            $table->boolean('seance_en_cours');
            $table->boolean('worker_controle');
            $table->boolean('installee');
            $table->string('reseau', 8)->nullable();
            $table->string('appareil', 40)->nullable();
            $table->timestamp('created_at')->useCurrent();
            $table->index('created_at');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('navigations_lentes');
    }
};
