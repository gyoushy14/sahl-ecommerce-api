import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { slugify } from '../../common/utils/slugify';
import { Category } from './entities/category.entity';

@Injectable()
export class CategoriesService {
  constructor(
    @InjectRepository(Category)
    private readonly repo: Repository<Category>,
  ) {}

  list(): Promise<Category[]> {
    return this.repo.find({ order: { name: 'ASC' } });
  }

  async getBySlug(slug: string): Promise<Category> {
    const category = await this.repo.findOne({ where: { slug } });
    if (!category) throw new NotFoundException(`Category "${slug}" not found`);
    return category;
  }

  async create(input: { name: string; description?: string | null }): Promise<Category> {
    const slug = await this.uniqueSlug(slugify(input.name));
    return this.repo.save(this.repo.create({ name: input.name, slug, description: input.description ?? null }));
  }

  async update(id: string, input: { name?: string; description?: string | null }): Promise<Category> {
    const category = await this.repo.findOne({ where: { id } });
    if (!category) throw new NotFoundException('Category not found');
    if (input.name !== undefined && input.name !== category.name) {
      category.name = input.name;
      category.slug = await this.uniqueSlug(slugify(input.name), id);
    }
    if (input.description !== undefined) category.description = input.description;
    return this.repo.save(category);
  }

  async remove(id: string): Promise<void> {
    const category = await this.repo.findOne({ where: { id } });
    if (!category) throw new NotFoundException('Category not found');
    await this.repo.remove(category);
  }

  private async uniqueSlug(base: string, excludeId?: string): Promise<string> {
    let candidate = base;
    let suffix = 2;
    while (true) {
      const existing = await this.repo.findOne({ where: { slug: candidate } });
      if (!existing || existing.id === excludeId) return candidate;
      candidate = `${base}-${suffix++}`;
    }
  }
}