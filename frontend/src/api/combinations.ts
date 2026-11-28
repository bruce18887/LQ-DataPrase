import api from './index'
import type { DataCombination } from '../types'

export interface CombinationInput {
  /** 组合名；kind='batch' 时可省略，后端缺省取 batch_name */
  name?: string
  description?: string
  /** 组合类型；缺省按普通组合（lab）创建 */
  kind?: 'batch' | 'lab'
  /** 批次组合必须给出对应批次名（kind='batch' 时由后端校验） */
  batch_name?: string
}

export const combinationsApi = {
  list: () => api.get<DataCombination[]>('/combinations/'),
  create: (input: CombinationInput) => api.post<DataCombination>('/combinations/', input),
  update: (id: number, input: Partial<CombinationInput>) =>
    api.patch<DataCombination>(`/combinations/${id}/`, input),
  remove: (id: number) => api.delete(`/combinations/${id}/`),
}
