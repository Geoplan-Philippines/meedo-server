import { Test, TestingModule } from "@nestjs/testing";
import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";

import { TICKET_CATEGORY_EVENTS, TicketCategoriesService } from "./ticket-categories.service";
import { PrismaService } from "../../../../core/database/prisma.service";
import { NotificationEvents } from "../../../notifications/notification-events";
import { CreateTicketCategoryDTO } from "../dto/create-ticket-category.dto";
import { UpdateTicketCategoryDTO } from "../dto/update-ticket-category.dto";

const organizationId = "org-geo";

const mockTicketCategory = {
  id: "category-uuid-1",
  name: "Hardware",
  description: "Hardware tickets",
  titlePrefix: null,
  organizationId,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const mockPrismaService = {
  member: { findUnique: jest.fn() },
  ticketCategory: {
    create: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
};

const mockEvents = { emitToOrganization: jest.fn() };

describe("TicketCategoriesService", () => {
  let service: TicketCategoriesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TicketCategoriesService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: NotificationEvents, useValue: mockEvents },
      ],
    }).compile();

    service = module.get<TicketCategoriesService>(TicketCategoriesService);
    jest.resetAllMocks();
    mockPrismaService.member.findUnique.mockResolvedValue({
      id: "admin-member",
      role: "admin",
    });
    mockPrismaService.ticketCategory.findFirst.mockResolvedValue(null);
  });

  describe("createTicketCategory", () => {
    const dto = {
      name: "Hardware",
      description: "Hardware tickets",
    };

    it("creates a category scoped to the current organization", async () => {
      mockPrismaService.ticketCategory.create.mockResolvedValue(
        mockTicketCategory,
      );

      const result = await service.createTicketCategory(
        dto,
        organizationId,
        "admin-user",
      );

      expect(mockPrismaService.ticketCategory.create).toHaveBeenCalledWith({
        data: {
          name: dto.name,
          description: dto.description,
          titlePrefix: null,
          organization: { connect: { id: organizationId } },
        },
      });
      expect(result).toEqual(mockTicketCategory);
    });

    it("stores the title prefix and tells every open tab in the organization", async () => {
      const created = { ...mockTicketCategory, name: "Bug Fix", titlePrefix: "BUG" };
      mockPrismaService.ticketCategory.create.mockResolvedValue(created);

      await service.createTicketCategory({ name: "Bug Fix", titlePrefix: "BUG" }, organizationId, "admin-user");

      const [[stored]] = mockPrismaService.ticketCategory.create.mock.calls as [[{ data: object }]];
      expect(stored.data).toMatchObject({ titlePrefix: "BUG" });
      expect(mockEvents.emitToOrganization).toHaveBeenCalledWith(organizationId, TICKET_CATEGORY_EVENTS.created, created);
    });

    it("rejects a prefix another category in the organization uses, naming it", async () => {
      mockPrismaService.ticketCategory.findFirst.mockResolvedValue({ name: "Bug Fix", titlePrefix: "BUG" });

      await expect(service.createTicketCategory({ name: "Defect", titlePrefix: "BUG" }, organizationId, "admin-user"))
        .rejects.toThrow('The prefix BUG is already used by "Bug Fix". Choose another prefix.');
      expect(mockPrismaService.ticketCategory.findFirst).toHaveBeenCalledWith({
        where: { organizationId, OR: [{ name: "Defect" }, { titlePrefix: "BUG" }] },
        select: { name: true, titlePrefix: true },
      });
      expect(mockPrismaService.ticketCategory.create).not.toHaveBeenCalled();
      expect(mockEvents.emitToOrganization).not.toHaveBeenCalled();
    });

    it("rejects a duplicate name with a clear message", async () => {
      mockPrismaService.ticketCategory.findFirst.mockResolvedValue({ name: "Hardware", titlePrefix: null });

      await expect(service.createTicketCategory(dto, organizationId, "admin-user")).rejects.toThrow(
        new ConflictException('A category named "Hardware" already exists. Choose another name.'),
      );
    });

    it("turns a concurrent unique-index clash on the prefix into the same message", async () => {
      mockPrismaService.ticketCategory.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ name: "Bug Fix" });
      mockPrismaService.ticketCategory.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          clientVersion: "7",
          meta: { target: ["organization_id", "title_prefix"] },
        }),
      );

      await expect(service.createTicketCategory({ name: "Defect", titlePrefix: "BUG" }, organizationId, "admin-user"))
        .rejects.toThrow('The prefix BUG is already used by "Bug Fix"');
    });

    it("refuses members who are not owners or admins", async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: "member", role: "member" });

      await expect(service.createTicketCategory(dto, organizationId, "member-user")).rejects.toThrow(ForbiddenException);
      expect(mockPrismaService.ticketCategory.create).not.toHaveBeenCalled();
    });
  });

  describe("updateTicketCategory", () => {
    it("checks uniqueness against other categories only, then broadcasts the change", async () => {
      mockPrismaService.ticketCategory.findFirst
        .mockResolvedValueOnce({ id: "category-uuid-1" })
        .mockResolvedValueOnce(null);
      const updated = { ...mockTicketCategory, titlePrefix: "HW" };
      mockPrismaService.ticketCategory.update.mockResolvedValue(updated);

      await service.updateTicketCategory("category-uuid-1", { titlePrefix: "HW" }, organizationId, "admin-user");

      expect(mockPrismaService.ticketCategory.findFirst).toHaveBeenLastCalledWith({
        where: { organizationId, OR: [{ titlePrefix: "HW" }], NOT: { id: "category-uuid-1" } },
        select: { name: true, titlePrefix: true },
      });
      expect(mockPrismaService.ticketCategory.update).toHaveBeenCalledWith({ where: { id: "category-uuid-1" }, data: { titlePrefix: "HW" } });
      expect(mockEvents.emitToOrganization).toHaveBeenCalledWith(organizationId, TICKET_CATEGORY_EVENTS.updated, updated);
    });

    it("clears the prefix with null without a uniqueness lookup", async () => {
      mockPrismaService.ticketCategory.findFirst.mockResolvedValueOnce({ id: "category-uuid-1" });
      mockPrismaService.ticketCategory.update.mockResolvedValue(mockTicketCategory);

      await service.updateTicketCategory("category-uuid-1", { titlePrefix: null }, organizationId, "admin-user");

      expect(mockPrismaService.ticketCategory.findFirst).toHaveBeenCalledTimes(1);
      expect(mockPrismaService.ticketCategory.update).toHaveBeenCalledWith({ where: { id: "category-uuid-1" }, data: { titlePrefix: null } });
    });
  });

  describe("deleteTicketCategory", () => {
    it("deletes a category that belongs to the organization and broadcasts its id", async () => {
      mockPrismaService.ticketCategory.findFirst.mockResolvedValue({
        id: "category-uuid-1",
      });
      mockPrismaService.ticketCategory.delete.mockResolvedValue(
        mockTicketCategory,
      );

      const result = await service.deleteTicketCategory(
        "category-uuid-1",
        organizationId,
        "admin-user",
      );

      expect(mockPrismaService.ticketCategory.delete).toHaveBeenCalledWith({
        where: { id: "category-uuid-1" },
      });
      expect(result).toEqual(mockTicketCategory);
      expect(mockEvents.emitToOrganization).toHaveBeenCalledWith(organizationId, TICKET_CATEGORY_EVENTS.deleted, { id: "category-uuid-1" });
    });

    it("throws NotFoundException when the category is missing or in another org", async () => {
      mockPrismaService.ticketCategory.findFirst.mockResolvedValue(null);

      await expect(
        service.deleteTicketCategory(
          "nonexistent-id",
          organizationId,
          "admin-user",
        ),
      ).rejects.toThrow(NotFoundException);

      expect(mockPrismaService.ticketCategory.delete).not.toHaveBeenCalled();
      expect(mockEvents.emitToOrganization).not.toHaveBeenCalled();
    });
  });
});

describe("ticket category title prefix validation", () => {
  const check = async (dtoClass: typeof CreateTicketCategoryDTO | typeof UpdateTicketCategoryDTO, payload: object) => {
    const dto = plainToInstance(dtoClass, payload);
    return { dto, errors: await validate(dto) };
  };

  it.each([
    ["BUG", "BUG"],
    ["bug", "BUG"],
    ["[Improv]", "IMPROV"],
    [" qa ", "QA"],
    ["V2", "V2"],
  ])("accepts %p and stores it as %p", async (titlePrefix, stored) => {
    const { dto, errors } = await check(CreateTicketCategoryDTO, { name: "Bug Fix", titlePrefix });
    expect(errors).toEqual([]);
    expect(dto.titlePrefix).toBe(stored);
  });

  it.each(["B", "ABCDEFGHIJK", "BUG FIX", "BUG-1", "ÑAN", 42])("rejects %p", async (titlePrefix) => {
    const { errors } = await check(CreateTicketCategoryDTO, { name: "Bug Fix", titlePrefix });
    expect(errors.map((error) => error.property)).toEqual(["titlePrefix"]);
  });

  it("treats the prefix as optional and a blank one as no prefix", async () => {
    expect((await check(CreateTicketCategoryDTO, { name: "Bug Fix" })).errors).toEqual([]);
    const blank = await check(UpdateTicketCategoryDTO, { titlePrefix: "  " });
    expect(blank.errors).toEqual([]);
    expect(blank.dto.titlePrefix).toBeNull();
    const cleared = await check(UpdateTicketCategoryDTO, { titlePrefix: null });
    expect(cleared.errors).toEqual([]);
    expect(cleared.dto.titlePrefix).toBeNull();
  });
});
