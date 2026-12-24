"""Local theme favorites, newest first."""

MAX_FAVORITES = 60


def normalize(ids, valid_ids) -> list[str]:
    if not isinstance(ids, list):
        return []
    result = []
    for item in ids:
        if not isinstance(item, str):
            continue
        theme = item.strip()
        if theme in valid_ids and theme not in result:
            result.append(theme)
            if len(result) == MAX_FAVORITES:
                break
    return result


def is_favorite(current, theme_id) -> bool:
    return isinstance(current, list) and isinstance(theme_id, str) and theme_id in current


def toggle(current, theme_id, valid_ids) -> list[str]:
    if not isinstance(theme_id, str) or theme_id not in valid_ids:
        raise ValueError("없는 테마입니다.")
    favorites = normalize(current, valid_ids)
    if is_favorite(favorites, theme_id):
        favorites.remove(theme_id)
        return favorites
    return [theme_id, *favorites[:MAX_FAVORITES - 1]]
