<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * @property int $id
 * @property int $user_id
 * @property int $achievement_id
 * @property \Illuminate\Support\Carbon $achieved_at
 */
class UserAchievement extends Model
{
    /** @use HasFactory<\Database\Factories\UserAchievementFactory> */
    use HasFactory;

    #[\Override]
    protected $fillable = [
        'user_id',
        'achievement_id',
        'achieved_at',
    ];

    #[\Override]
    protected function casts(): array
    {
        return [
            'achieved_at' => 'datetime',
        ];
    }
}
