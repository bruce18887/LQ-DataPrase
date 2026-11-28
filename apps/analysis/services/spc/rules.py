def three_sigma_violation(value: float, lower: float, upper: float) -> str | None:
    if value > upper:
        return 'above_ucl'
    if value < lower:
        return 'below_lcl'
    return None
